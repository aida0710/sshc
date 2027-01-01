package remotesync

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"

	"sshc/internal/envelope"
	"sshc/internal/objectstore"
	"sshc/internal/storage"
)

func (s *Service) PushUsing(ctx context.Context, syncKeyProvider KeyProvider, message string) (PushResult, error) {
	s.operationMutex.Lock()
	defer s.operationMutex.Unlock()
	// Preserve the public Push contract for a vault that has no remote target:
	// configuration is the first prerequisite, before a synchronization key.
	if _, err := s.configuredBinding(); err != nil {
		return PushResult{}, err
	}
	syncKey, err := currentOperationKey(syncKeyProvider)
	if err != nil {
		return PushResult{}, err
	}
	return s.push(ctx, syncKey, "", message)
}

func (s *Service) ForcePushUsing(ctx context.Context, syncKeyProvider KeyProvider, confirmation ForcePushConfirmation, message string) (PushResult, error) {
	s.operationMutex.Lock()
	defer s.operationMutex.Unlock()
	binding, err := s.validateForcePushBinding(confirmation)
	if err != nil {
		return PushResult{}, err
	}
	syncKey, err := currentOperationKey(syncKeyProvider)
	if err != nil {
		return PushResult{}, err
	}
	if err := validateForcePushGeneration(ctx, binding, confirmation); err != nil {
		return PushResult{}, err
	}
	return s.push(ctx, syncKey, confirmation.ETag, message)
}

func (s *Service) validateForcePushBinding(confirmation ForcePushConfirmation) (remoteBinding, error) {
	if confirmation.ETag == "" || confirmation.bindingVersion == 0 || confirmation.targetID == "" ||
		confirmation.Evidence != forcePushEvidence(confirmation.bindingVersion, confirmation.targetID, confirmation.ETag) {
		return remoteBinding{}, ErrForcePushTarget
	}
	binding, version, err := s.configuredBindingVersion()
	if err != nil {
		return remoteBinding{}, err
	}
	if version != confirmation.bindingVersion || targetID(binding.config) != confirmation.targetID {
		return remoteBinding{}, ErrRemoteMoved
	}
	return binding, nil
}

func validateForcePushGeneration(ctx context.Context, binding remoteBinding, confirmation ForcePushConfirmation) error {
	etag, err := binding.client.Head(ctx, ObjectKeyFor(binding.config))
	if err != nil {
		if errors.Is(err, objectstore.ErrNotFound) {
			return ErrRemoteMoved
		}
		return err
	}
	if etag != confirmation.ETag {
		return ErrRemoteMoved
	}
	return nil
}

func currentOperationKey(syncKeyProvider KeyProvider) (string, error) {
	if syncKeyProvider == nil {
		return "", errors.New("synchronization key provider is not configured")
	}
	syncKey, err := syncKeyProvider()
	if err != nil {
		return "", err
	}
	if syncKey == "" {
		return "", ErrWeakPassphrase
	}
	return syncKey, nil
}

func (s *Service) push(ctx context.Context, syncKey, forcedETag, message string) (PushResult, error) {
	binding, err := s.configuredBinding()
	if err != nil {
		return PushResult{}, err
	}
	if err := s.ensureNoKeyRecovery(ctx, binding); err != nil {
		return PushResult{}, err
	}
	if binding.config.Direction == DirectionPull {
		return PushResult{}, ErrPushRefused
	}
	current, err := s.readState()
	if err != nil {
		return PushResult{}, err
	}
	if current.Origin == "" {
		if current.Origin, err = s.newOrigin(); err != nil {
			return PushResult{}, err
		}
	}

	manifest, contents, err := s.Collect()
	if err != nil {
		return PushResult{}, err
	}
	manifest.Origin = current.Origin
	objectKey := ObjectKeyFor(binding.config)
	sameTarget := stateMatchesTarget(current, binding.config)
	if !sameTarget {
		// 別のremote headに保存されたbaseを、新しいbucketの親として記録しない。
		current.ETag = ""
		current.Base = nil
	}
	// state の base は vault 文書とスニペットの文書の digest を鍵付きで持つ。いま
	// 集めた文書と比べられる形に戻してから差分を取る。
	if current.Base, err = s.comparableBase(current.Base, plainDigests{}.addManifest(&manifest)); err != nil {
		return PushResult{}, err
	}
	// 親との差分は、保存するかどうかの判断、生成する message、ユーザーへ見せる
	// 変更一覧で同じものを指す。ここで一度だけ求める。
	changes := diffManifests(current.Base, manifest)
	if forcedETag == "" && sameTarget && current.Base != nil && !changes.any() {
		return PushResult{}, ErrNothingToPush
	}
	parentRevision, err := baseRevision(current.Base)
	if err != nil {
		return PushResult{}, err
	}
	manifest.Ancestors = manifestAncestors(current.Base)
	if strings.TrimSpace(message) == "" {
		message = draftFrom(changes).Message
	}
	manifest.Message = message
	if err := FinalizeManifest(&manifest, parentRevision); err != nil {
		return PushResult{}, err
	}
	sealed, err := sealSnapshot(manifest, contents, syncKey)
	if err != nil {
		return PushResult{}, err
	}
	result := PushResult{
		Summary: snapshotSummary(manifest, contents, len(sealed)),
		Added:   changes.added, Modified: changes.modified, Removed: changes.removed,
	}
	etag, err := s.uploadSnapshot(ctx, snapshotUpload{
		binding: binding, objectKey: objectKey, createdAt: manifest.CreatedAt, origin: current.Origin,
		sealed: sealed, forcedETag: forcedETag, knownETag: current.ETag,
	}, &result)
	if err != nil {
		return result, err
	}
	result.CompletedAt = s.now()
	operation := SyncOperation{
		Kind: OperationPush, Summary: result.Summary,
		ObjectCount: result.ObjectCount, UploadedBytes: result.UploadedBytes,
		CompletedAt: result.CompletedAt,
	}
	if err := s.writeState(state{
		ETag: etag, Key: objectKey, Target: targetID(binding.config), Base: &manifest, Origin: current.Origin,
		LastOperation: &operation,
	}); err != nil {
		return result, err
	}
	return result, nil
}

// baseRevision は、親にする base の revision を返す。base が無ければ空を返す。
// revision を持たない base は、中身から求める。
func baseRevision(base *Manifest) (string, error) {
	if base == nil {
		return "", nil
	}
	if base.Revision != "" {
		return base.Revision, nil
	}
	return RevisionFor(*base)
}

// sealSnapshot は、manifest と中身を 1 つのアーカイブにし、同期鍵から導いた鍵で暗号化する。
func sealSnapshot(manifest Manifest, contents map[string][]byte, syncKey string) ([]byte, error) {
	archive, err := Build(manifest, contents)
	if err != nil {
		return nil, err
	}
	derivedKey, err := envelope.Derive(syncKey)
	if err != nil {
		return nil, err
	}
	sealed, err := derivedKey.Seal(archive)
	derivedKey.Destroy()
	return sealed, err
}

// snapshotUpload は、暗号化した世代を remote へ置くのに要るもの。
type snapshotUpload struct {
	binding   remoteBinding
	objectKey string
	createdAt string
	origin    string
	sealed    []byte
	// forcedETag は、強制 push でユーザーが確かめたライブの ETag である。空なら
	// ふだんの push で、knownETag（前回の push か pull で知ったもの）を条件にする。
	forcedETag string
	knownETag  string
}

// liveWriteCondition は、ライブの条件付き書き込みの条件を返す。知っている ETag と
// 一致するときだけ置き換え、ETag を知らなければ、まだ何も無いときだけ置く。
func (u snapshotUpload) liveWriteCondition() (ifMatch, ifNoneMatch string) {
	if u.forcedETag != "" {
		return u.forcedETag, ""
	}
	if u.knownETag != "" {
		return u.knownETag, ""
	}
	return "", "*"
}

// uploadSnapshot は、日付付きの履歴の候補を置いてから、ライブを条件付きで置き換え、
// ライブの新しい ETag を返す。置けたオブジェクトの数とバイト数は、途中で失敗した
// ときも result に数える。
func (s *Service) uploadSnapshot(ctx context.Context, upload snapshotUpload, result *PushResult) (string, error) {
	client := upload.binding.client
	// 日付付きの候補が先。それが失敗すればライブは更新しない。ライブの条件付き
	// 書き込みが競争に負けたことを確定できた場合は、この候補だけを削除する。
	s.historySeq++
	dated, err := snapshotKeyFor(upload.binding.config, upload.createdAt, upload.origin, upload.sealed, s.historySeq)
	if err != nil {
		return "", err
	}
	if _, err := putConditionally(ctx, client, conditionalPut{
		objectKey: dated, body: upload.sealed, ifNoneMatch: "*",
	}); err != nil {
		return "", err
	}
	result.ObjectCount++
	result.UploadedBytes += int64(len(upload.sealed))

	ifMatch, ifNoneMatch := upload.liveWriteCondition()
	etag, err := putConditionally(ctx, client, conditionalPut{
		objectKey: upload.objectKey, body: upload.sealed, ifMatch: ifMatch, ifNoneMatch: ifNoneMatch,
	})
	if errors.Is(err, objectstore.ErrPreconditionFailed) {
		if cleanupErr := client.Delete(ctx, dated); cleanupErr != nil {
			return "", errors.Join(ErrRemoteMoved, fmt.Errorf("remove the rejected history candidate: %w", cleanupErr))
		}
		return "", ErrRemoteMoved
	}
	if err != nil {
		return "", err
	}
	result.ObjectCount++
	result.UploadedBytes += int64(len(upload.sealed))
	return etag, nil
}

// PushDraft returns the same generated message used by unattended pushes.
func (s *Service) PushDraft() (PushDraft, error) {
	s.operationMutex.Lock()
	defer s.operationMutex.Unlock()
	manifest, err := s.collectManifest()
	if err != nil {
		return PushDraft{}, err
	}
	current, err := s.readState()
	if err != nil {
		return PushDraft{}, err
	}
	binding, err := s.configuredBinding()
	if err != nil {
		return PushDraft{}, err
	}
	base := current.Base
	if !stateMatchesTarget(current, binding.config) {
		base = nil
	}
	base, err = s.comparableBase(base, plainDigests{}.addManifest(&manifest))
	if err != nil {
		return PushDraft{}, err
	}
	return draftFor(base, manifest), nil
}

func (s *Service) liveSnapshotFollows(
	ctx context.Context,
	binding remoteBinding,
	syncKey string,
	base *Manifest,
	incoming Manifest,
	incomingCiphertextDigest string,
) (bool, error) {
	if base == nil {
		return true, nil
	}
	if incoming.Revision == base.Revision || incoming.ParentRevision == base.Revision {
		return true, nil
	}
	if slices.Contains(incoming.Ancestors, base.Revision) {
		return true, nil
	}
	infos, _, err := binding.client.ListNewest(
		ctx, joinKey(binding.config.Path, SnapshotPrefix), maxHistoryGraphRevisions,
	)
	if err != nil {
		return false, err
	}
	sortSnapshotsNewestFirst(infos)
	manifests := make(map[string]Manifest, len(infos))
	type cachedOpen struct {
		manifest Manifest
		valid    bool
	}
	opened := make(map[string]cachedOpen, len(infos)+1)
	// Push publishes the exact same sealed bytes to the dated and live keys.
	// Seed the cache with the live object which pull already authenticated, so
	// encountering its immutable copy does not spend a second KDF attempt.
	opened[incomingCiphertextDigest] = cachedOpen{manifest: incoming, valid: true}
	openAttempts := 0
	var downloaded int64
	for _, info := range infos {
		if info.Size <= 0 || downloaded+info.Size > maxHistoryGraphBytes {
			return false, nil
		}
		object, err := binding.client.Get(ctx, info.Key)
		if err != nil {
			if errors.Is(err, objectstore.ErrNotFound) {
				// LIST described this immutable history object but it disappeared
				// before GET. Its absence cannot prove ancestry and is a changed
				// remote graph, not a generic connectivity failure.
				return false, ErrRemoteMoved
			}
			return false, err
		}
		if info.ETag == "" || object.ETag != info.ETag {
			return false, ErrRemoteMoved
		}
		downloaded += int64(len(object.Body))
		ciphertextDigest := storage.Digest(object.Body)
		cached, seen := opened[ciphertextDigest]
		if !seen {
			if openAttempts >= maxLiveLineageOpenAttempts {
				return false, nil
			}
			openAttempts++
			manifest, _, openErr := openSnapshotObject(object, syncKey)
			cached = cachedOpen{manifest: manifest, valid: openErr == nil}
			opened[ciphertextDigest] = cached
		}
		if !cached.valid {
			// A missing or unreadable link cannot prove ancestry. Fail closed rather
			// than treating a partial graph as permission to apply the live object.
			continue
		}
		manifests[cached.manifest.Revision] = cached.manifest
		if lineageReaches(manifests, incoming.ParentRevision, base.Revision) {
			return true, nil
		}
	}
	return false, nil
}

func manifestAncestors(base *Manifest) []string {
	if base == nil || !validRevision(base.Revision) {
		return nil
	}
	ancestors := make([]string, 0, min(MaxManifestAncestors, 1+len(base.Ancestors)))
	ancestors = append(ancestors, base.Revision)
	for _, revision := range base.Ancestors {
		if len(ancestors) == MaxManifestAncestors || slices.Contains(ancestors, revision) {
			break
		}
		ancestors = append(ancestors, revision)
	}
	return ancestors
}

func lineageReaches(manifests map[string]Manifest, revision, wanted string) bool {
	seen := map[string]bool{}
	for revision != "" && !seen[revision] {
		if revision == wanted {
			return true
		}
		seen[revision] = true
		ancestor, ok := manifests[revision]
		if !ok {
			return false
		}
		revision = ancestor.ParentRevision
	}
	return false
}

type ForcePushConfirmation struct {
	ETag     string
	Evidence string

	bindingVersion uint64
	targetID       string
}

// forcePushConfirmationTimeout は、強制 push の確認を作るときに、同期先の今の ETag を
// 問い合わせる上限。ユーザーは確認の画面の前で待っているので、応答しない object store に
// objectstore の要求の上限（30分）まで待たせない。確認の発行と強制 push の本番の
// どちらの入口から呼ばれても同じ上限になるよう、ハンドラではなくここで決める。
const forcePushConfirmationTimeout = 30 * time.Second

// ForcePushConfirmation binds one action token to the current configured
// binding, target identity, and live ETag. ForcePush validates the complete
// confirmation again while holding operationMutex, then retains the remote CAS as
// the final guard against a writer outside this process.
func (s *Service) ForcePushConfirmation(ctx context.Context, target string) (ForcePushConfirmation, error) {
	s.operationMutex.Lock()
	defer s.operationMutex.Unlock()
	if target != ForcePushTarget {
		return ForcePushConfirmation{}, ErrForcePushTarget
	}
	binding, bindingVersion, err := s.configuredBindingVersion()
	if err != nil {
		return ForcePushConfirmation{}, err
	}
	objectKey := ObjectKeyFor(binding.config)
	statCtx, cancel := context.WithTimeout(ctx, forcePushConfirmationTimeout)
	defer cancel()
	live, err := binding.client.Stat(statCtx, objectKey)
	if err != nil {
		if errors.Is(err, objectstore.ErrNotFound) {
			return ForcePushConfirmation{}, ErrNoSnapshot
		}
		return ForcePushConfirmation{}, err
	}
	targetIdentity := targetID(binding.config)
	evidence := forcePushEvidence(bindingVersion, targetIdentity, live.ETag)
	return ForcePushConfirmation{
		ETag: live.ETag, Evidence: evidence,
		bindingVersion: bindingVersion, targetID: targetIdentity,
	}, nil
}

func forcePushEvidence(bindingVersion uint64, target, etag string) string {
	return storage.Digest([]byte(strings.Join([]string{
		"force-push-v2", fmt.Sprintf("%d", bindingVersion), target, etag,
	}, "\x00")))
}

func snapshotSummary(manifest Manifest, contents map[string][]byte, snapshotBytes int) SnapshotSummary {
	var sourceBytes int64
	for _, body := range contents {
		sourceBytes += int64(len(body))
	}
	return SnapshotSummary{
		CreatedAt: manifest.CreatedAt, FileCount: len(manifest.Files),
		SourceBytes: sourceBytes, SnapshotBytes: int64(snapshotBytes),
	}
}
