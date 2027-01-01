package remotesync

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"time"

	"sshc/internal/envelope"
	"sshc/internal/objectstore"
	"sshc/internal/storage"
	"sshc/internal/strictjson"
)

// KeyRecoveryPath records only remote generation metadata for an interrupted
// key rotation. Key material remains solely in the encrypted secret service.
const KeyRecoveryPath = "sshc/sync-key-recovery.json"

// keyRollbackTimeoutは、鍵の交換が同期先を進めたあとに失敗したとき、元の暗号文を書き戻す
// PUTに与える時間。呼び出し元が取り消しても巻き戻しを一度は最後まで試せるよう、呼び出し元の
// 期限とは別に持つ。同期先が応答しないときに、鍵の交換を終わらせないまま待ち続けないための上限。
const keyRollbackTimeout = 30 * time.Second

type keyRecoveryJournal struct {
	SchemaVersion       int    `json:"schemaVersion"`
	Phase               string `json:"phase"`
	Target              string `json:"target"`
	ObjectKey           string `json:"objectKey"`
	OldETag             string `json:"oldETag"`
	NewETag             string `json:"newETag,omitempty"`
	OldCiphertextSHA256 string `json:"oldCiphertextSHA256"`
	NewCiphertextSHA256 string `json:"newCiphertextSHA256"`
}

// NewReplacementKey は、キーの置き換えに使うキーを作る。
//
// 前の置き換えが成否の分からないまま止まっていれば、作らずに、そのときの新しいキーを返す。
// リモートはもうそのキーで暗号化されているかもしれないので、別のキーでは復旧できない。
func (s *Service) NewReplacementKey() (string, error) {
	s.mutex.Lock()
	interrupted := s.interruptedKey
	s.mutex.Unlock()
	if interrupted != "" {
		return interrupted, nil
	}
	return NewKey()
}

// keepInterruptedKey は、復旧の記録を書いた置き換えの新しいキーを、記録を消すまで持つ。
// bindingVersion は置き換えを始めたときの接続一式の世代で、そのあとに Vault がロックされて
// 手放されていれば、キーも残さない。
func (s *Service) keepInterruptedKey(newKey string, bindingVersion uint64) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.bindingVersion == bindingVersion {
		s.interruptedKey = newKey
	}
}

func (s *Service) dropInterruptedKey() {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.interruptedKey = ""
}

func (s *Service) ReplaceKeyUsing(ctx context.Context, newKey string, confirmHistoryLoss bool, provider KeyReplacementProvider) error {
	s.operationMutex.Lock()
	defer s.operationMutex.Unlock()
	if provider == nil {
		return errors.New("sync key replacement provider is not configured")
	}
	oldKey, commit, err := provider()
	if err != nil {
		return err
	}
	return s.replaceKey(ctx, oldKey, newKey, confirmHistoryLoss, commit)
}

func (s *Service) replaceKey(ctx context.Context, oldKey, newKey string, confirmHistoryLoss bool, commit func() error) error {
	if commit == nil {
		return errors.New("sync key commit is not configured")
	}
	if !s.Configured() {
		return commit()
	}
	binding, bindingVersion, err := s.configuredBindingVersion()
	if err != nil {
		return err
	}
	if handled, err := s.resolveKeyRecovery(ctx, binding, newKey, commit); handled || err != nil {
		return err
	}
	if oldKey == "" || oldKey == newKey {
		return commit()
	}
	if !confirmHistoryLoss {
		return ErrHistoryKeyLossConfirmation
	}
	current, err := s.readState()
	if err != nil {
		return err
	}
	if !stateMatchesTarget(current, binding.config) || current.ETag == "" {
		return commit()
	}
	objectKey := ObjectKeyFor(binding.config)
	object, err := binding.client.Get(ctx, objectKey)
	if err != nil {
		if errors.Is(err, objectstore.ErrNotFound) {
			return ErrRemoteMoved
		}
		return err
	}
	if object.ETag != current.ETag {
		// 別のマシンが先にこのキーへ置き換えていれば、リモートはもうこのキーで開ける。断ると、保存済みの
		// 古いキーでは受信もできず、このマシンは同期に戻れない。保存するのはキーだけにし、リモートの
		// 変更は次の受信で確かめる。
		if _, _, err := openSnapshotObject(object, newKey); err != nil {
			return ErrRemoteMoved
		}
		return commit()
	}
	archive, openedKey, err := envelope.OpenRemote(object.Body, oldKey)
	if err != nil {
		return err
	}
	openedKey.Destroy()
	// Rotation is deliberately not a legacy reader. Refuse to bless ciphertext
	// whose snapshot schema this binary would not otherwise accept.
	if _, _, err := Read(archive); err != nil {
		return err
	}
	key, err := envelope.Derive(newKey)
	if err != nil {
		return err
	}
	resealed, err := key.Seal(archive)
	key.Destroy()
	if err != nil {
		return err
	}
	recovery := keyRecoveryJournal{
		SchemaVersion: keyRecoverySchemaVersion, Phase: keyRecoveryPrepared,
		Target: targetID(binding.config), ObjectKey: objectKey, OldETag: object.ETag,
		OldCiphertextSHA256: storage.Digest(object.Body),
		NewCiphertextSHA256: storage.Digest(resealed),
	}
	if err := s.writeKeyRecovery(recovery); err != nil {
		return err
	}
	s.keepInterruptedKey(newKey, bindingVersion)
	newETag, err := putConditionally(ctx, binding.client, conditionalPut{
		objectKey: objectKey, body: resealed, ifMatch: object.ETag,
	})
	if err != nil {
		if errors.Is(err, objectstore.ErrPreconditionFailed) {
			if cleanupErr := s.removeKeyRecovery(); cleanupErr != nil {
				return errors.Join(err, ErrRecoveryRequired, fmt.Errorf("clear sync key recovery journal: %w", cleanupErr))
			}
			return ErrRemoteMoved
		}
		// A timeout, disconnect, or 5xx can arrive after the store committed the
		// conditional PUT. Keep the prepared evidence until a fresh GET proves
		// whether the live body is exactly the old or new ciphertext.
		return errors.Join(err, ErrRecoveryRequired)
	}
	recovery.Phase = keyRecoveryRemoteAdvanced
	recovery.NewETag = newETag
	rollback := func(cause error) error {
		rollbackCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), keyRollbackTimeout)
		defer cancel()
		rollbackETag, rollbackErr := putConditionally(rollbackCtx, binding.client, conditionalPut{
			objectKey: objectKey, body: object.Body, ifMatch: newETag,
		})
		if rollbackErr != nil {
			if errors.Is(rollbackErr, objectstore.ErrPreconditionFailed) {
				rollbackErr = ErrRemoteMoved
			}
			return errors.Join(cause, ErrRecoveryRequired, fmt.Errorf("restore remote sync key: %w", rollbackErr))
		}
		restored := current
		restored.ETag = rollbackETag
		if stateErr := s.writeState(restored); stateErr != nil {
			return errors.Join(cause, ErrRecoveryRequired, fmt.Errorf("record restored remote sync key: %w", stateErr))
		}
		if removeErr := s.removeKeyRecovery(); removeErr != nil {
			return errors.Join(cause, ErrRecoveryRequired, fmt.Errorf("clear sync key recovery journal: %w", removeErr))
		}
		return cause
	}
	if err := s.writeKeyRecovery(recovery); err != nil {
		return rollback(errors.Join(ErrRecoveryRequired, fmt.Errorf("record advanced remote sync key: %w", err)))
	}
	advanced := current
	advanced.ETag = newETag
	if err := s.writeState(advanced); err != nil {
		return rollback(err)
	}
	if err := commit(); err != nil {
		return rollback(err)
	}
	if err := s.removeKeyRecovery(); err != nil {
		return errors.Join(ErrRecoveryRequired, fmt.Errorf("clear sync key recovery journal: %w", err))
	}
	return nil
}

func (s *Service) resolveKeyRecovery(ctx context.Context, binding remoteBinding, candidate string, commit func() error) (bool, error) {
	journal, exists, err := s.readKeyRecovery()
	if err != nil || !exists {
		return exists, err
	}
	if journal.Target != targetID(binding.config) || journal.ObjectKey != ObjectKeyFor(binding.config) {
		return true, ErrRecoveryRequired
	}
	etag, err := binding.client.Head(ctx, journal.ObjectKey)
	if err != nil {
		if errors.Is(err, objectstore.ErrNotFound) {
			return true, ErrRecoveryRequired
		}
		return true, err
	}
	if etag == journal.OldETag {
		if err := s.adoptRecoveredETag(binding.config, etag, nil); err != nil {
			return true, err
		}
		return false, nil
	}
	object, err := binding.client.Get(ctx, journal.ObjectKey)
	if err != nil {
		return true, explainMissingObject(err, ErrRecoveryRequired)
	}
	if object.ETag != etag {
		return true, ErrRemoteMoved
	}
	bodyDigest := storage.Digest(object.Body)
	if bodyDigest == journal.OldCiphertextSHA256 {
		if err := s.adoptRecoveredETag(binding.config, etag, nil); err != nil {
			return true, err
		}
		// The remote conclusively contains the original ciphertext, so the
		// encrypted vault must remain on the original key. ReplaceKey may now
		// retry the requested rotation as a fresh operation.
		return false, nil
	}
	if bodyDigest != journal.NewCiphertextSHA256 {
		return true, ErrRecoveryRequired
	}
	if journal.Phase == keyRecoveryRemoteAdvanced && (journal.NewETag == "" || etag != journal.NewETag) {
		return true, ErrRecoveryRequired
	}
	archive, openedKey, err := envelope.OpenRemote(object.Body, candidate)
	if err != nil {
		return true, err
	}
	openedKey.Destroy()
	if _, _, err := Read(archive); err != nil {
		return true, err
	}
	if err := s.adoptRecoveredETag(binding.config, etag, commit); err != nil {
		return true, err
	}
	return true, nil
}

// adoptRecoveredETag は、鍵の作り直しの途中で止まった同期を、接続先に今ある etag に
// 合わせて終える。state が同じ接続先のものでなければ ErrRecoveryRequired を返す。
// commit は、state を書いてから復旧の記録を消す前に呼ぶ（nil なら呼ばない）。
func (s *Service) adoptRecoveredETag(target Config, etag string, commit func() error) error {
	current, err := s.readState()
	if err != nil {
		return err
	}
	if !stateMatchesTarget(current, target) || current.Base == nil {
		return ErrRecoveryRequired
	}
	current.ETag = etag
	if err := s.writeState(current); err != nil {
		return errors.Join(ErrRecoveryRequired, err)
	}
	if commit != nil {
		if err := commit(); err != nil {
			return errors.Join(ErrRecoveryRequired, err)
		}
	}
	if err := s.removeKeyRecovery(); err != nil {
		return errors.Join(ErrRecoveryRequired, err)
	}
	return nil
}

func (s *Service) keyRecoveryPath() string {
	return filepath.Join(s.workspace.Root(), filepath.FromSlash(KeyRecoveryPath))
}

func (s *Service) readKeyRecovery() (keyRecoveryJournal, bool, error) {
	body, err := s.workspace.FileSystem().ReadFile(s.keyRecoveryPath())
	if errors.Is(err, fs.ErrNotExist) {
		return keyRecoveryJournal{}, false, nil
	}
	if err != nil {
		return keyRecoveryJournal{}, false, err
	}
	var journal keyRecoveryJournal
	if err := strictjson.Decode(body, &journal); err != nil || journal.SchemaVersion != keyRecoverySchemaVersion ||
		journal.Target == "" || journal.ObjectKey == "" || journal.OldETag == "" ||
		len(journal.OldCiphertextSHA256) != 64 || len(journal.NewCiphertextSHA256) != 64 ||
		(journal.Phase != keyRecoveryPrepared && journal.Phase != keyRecoveryRemoteAdvanced) ||
		(journal.Phase == keyRecoveryRemoteAdvanced && journal.NewETag == "") {
		return keyRecoveryJournal{}, true, ErrRecoveryRequired
	}
	return journal, true, nil
}

func (s *Service) writeKeyRecovery(journal keyRecoveryJournal) error {
	body, err := json.MarshalIndent(journal, "", "  ")
	if err != nil {
		return err
	}
	body = append(body, '\n')
	if err := s.workspace.EnsureDirectory(s.workspace.StateDir()); err != nil {
		return err
	}
	precondition := storage.Precondition{}
	if current, readErr := s.workspace.FileSystem().ReadFile(s.keyRecoveryPath()); readErr == nil {
		precondition = storage.Precondition{Exists: true, Digest: storage.Digest(current)}
	} else if !errors.Is(readErr, fs.ErrNotExist) {
		return readErr
	}
	_, err = s.transactions.Commit(storage.Request{
		Operation: "sync.key-recovery",
		Changes: []storage.Change{{
			Path: s.keyRecoveryPath(), Contents: body, Precondition: precondition, SkipBackup: true,
		}},
	})
	return err
}

func (s *Service) removeKeyRecovery() error {
	body, err := s.workspace.FileSystem().ReadFile(s.keyRecoveryPath())
	if errors.Is(err, fs.ErrNotExist) {
		s.dropInterruptedKey()
		return nil
	}
	if err != nil {
		return err
	}
	if _, err := s.transactions.Commit(storage.Request{
		Operation: "sync.key-recovery.clear",
		Removals: []storage.Removal{{
			Path:         s.keyRecoveryPath(),
			Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(body)},
		}},
	}); err != nil {
		return err
	}
	s.dropInterruptedKey()
	return nil
}

// ensureNoKeyRecovery resolves only the outcome which can be proven without
// either key: a prepared rotation whose old ETag is still live. Every uncertain
// remote advance stops before another sync operation can obscure the evidence.
func (s *Service) ensureNoKeyRecovery(ctx context.Context, binding remoteBinding) error {
	journal, exists, err := s.readKeyRecovery()
	if err != nil || !exists {
		return err
	}
	if journal.Target != targetID(binding.config) || journal.ObjectKey != ObjectKeyFor(binding.config) {
		return ErrRecoveryRequired
	}
	etag, err := binding.client.Head(ctx, journal.ObjectKey)
	if err != nil {
		if errors.Is(err, objectstore.ErrNotFound) {
			return ErrRecoveryRequired
		}
		return err
	}
	if etag != journal.OldETag {
		return ErrRecoveryRequired
	}
	// The old ciphertext is still authoritative. A prepared journal therefore
	// proves that the remote CAS never advanced (or was rolled back before any
	// local key commit), so the marker can be safely cleared.
	return s.removeKeyRecovery()
}
