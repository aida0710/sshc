package application

import (
	"errors"
	"io/fs"
	"path/filepath"
	"time"

	"sshc/internal/config"
	"sshc/internal/storage"
)

var ErrUnknownRecoveryAction = errors.New("unknown recovery action")

func (s *Service) Pending() ([]PendingView, error) {
	pending, err := s.manager.Pending()
	if err != nil {
		return nil, err
	}
	views := make([]PendingView, 0, len(pending))
	for _, item := range pending {
		view := PendingView{
			ID:          item.ID,
			Operation:   item.Operation,
			Status:      item.Status,
			StartedAt:   item.StartedAt.UTC().Format(time.RFC3339),
			Committed:   item.Committed,
			CanComplete: item.CanComplete,
		}
		for _, entry := range item.Entries {
			view.Paths = append(view.Paths, s.displayPath(entry.Path))
		}
		views = append(views, view)
	}
	return views, nil
}

func (s *Service) Recover(identifier, action string) error {
	s.saveMutex.Lock()
	defer s.saveMutex.Unlock()
	var err error
	switch action {
	case "complete":
		err = s.manager.Complete(identifier)
	case "rollback":
		err = s.manager.Rollback(identifier)
	default:
		return ErrUnknownRecoveryAction
	}
	// 中断した変更が sshc エンジンの設定を書いていたら、完了でも取り消しでも自動ロックの
	// 時間が変わりうる。
	s.applyVaultAutoLock()
	return err
}

func (s *Service) History() ([]HistoryEntry, error) {
	records, err := s.manager.History()
	if err != nil {
		return nil, err
	}
	entries := make([]HistoryEntry, 0, len(records))
	for _, record := range records {
		entry := HistoryEntry{
			ID:        record.ID,
			Operation: record.Operation,
			Status:    record.Status,
			StartedAt: record.StartedAt.UTC().Format(time.RFC3339),
		}
		if !record.FinishedAt.IsZero() {
			entry.FinishedAt = record.FinishedAt.UTC().Format(time.RFC3339)
		}
		for _, path := range record.Paths {
			display := s.displayPath(path)
			entry.Paths = append(entry.Paths, display)
			relative, relativeErr := RelativePath(s.workspace.Root(), path)
			if relativeErr != nil || record.BackupDir == "" {
				continue
			}
			backup := filepath.Join(record.BackupDir, filepath.FromSlash(relative))
			if _, statErr := s.workspace.FileSystem().Lstat(backup); statErr == nil {
				entry.Restorable = append(entry.Restorable, display)
			}
		}
		entries = append(entries, entry)
	}
	return entries, nil
}

// reloadVaultAfterRestore は、書き戻した written に保管庫があれば、この実行へ読み直す。古い中身を配り
// 続けると、次の保存もディスクとの食い違いで断られる。いまの鍵で開けないときは閉じて、次のロック解除に
// ディスクから読ませる。
func (s *Service) reloadVaultAfterRestore(written []string) {
	if s.vault == nil {
		return
	}
	if err := s.vault.ReloadAfterRecovery(written); err != nil {
		s.vault.Lock()
	}
}

func (s *Service) Restore(identifier, relative string) (SaveResult, error) {
	s.saveMutex.Lock()
	defer s.saveMutex.Unlock()

	records, err := s.manager.History()
	if err != nil {
		return SaveResult{}, err
	}
	var record storage.HistoryRecord
	found := false
	for _, candidate := range records {
		if candidate.ID == identifier {
			record, found = candidate, true
		}
	}
	if !found {
		return SaveResult{}, storage.ErrUnknownTransaction
	}
	absolute, err := AbsolutePath(s.workspace.Root(), relative)
	if err != nil {
		return SaveResult{}, err
	}
	contents, err := s.manager.ReadBackup(filepath.Join(record.BackupDir, filepath.FromSlash(relative)))
	if err != nil {
		return SaveResult{}, err
	}
	current, exists, err := s.readFile(absolute)
	if err != nil {
		return SaveResult{}, err
	}
	graph, err := s.resolve()
	if err != nil {
		return SaveResult{}, err
	}

	if err := s.metadata.EnsureDirectory(); err != nil {
		return SaveResult{}, err
	}
	changes := []storage.Change{{Path: absolute, Contents: contents, Precondition: preconditionFor(current, exists)}}
	inRestored := connectionsIn(relative, config.Parse(contents))
	inCurrent := connectionsIn(relative, config.Parse(current))
	returning := func(identity HostIdentity) bool { return inRestored(identity) && !inCurrent(identity) }
	metadataChange, restoresMetadata, err := s.hostMetadataRestoredWith(record, relative, returning)
	if err != nil {
		return SaveResult{}, err
	}
	if restoresMetadata {
		changes = append(changes, metadataChange)
	}
	result, err := s.manager.Commit(storage.Request{
		Operation: "config.restore",
		Changes:   changes,
		Validation: configurationEdit{
			base:     map[string][]byte{filepath.Clean(absolute): current},
			baseline: diagnosticBaseline(graph),
		},
	})
	if err != nil {
		return SaveResult{}, err
	}
	s.applyVaultAutoLock()
	s.reloadVaultAfterRestore([]string{absolute})
	return SaveResult{
		TransactionID: result.ID,
		Written:       []string{relative},
		Preview: SavePreview{
			Operation: "config.restore",
			Diffs:     []FileDiff{BuildFileDiff(relative, diskOrNil(current, exists), contents)},
		},
	}, nil
}

// hostMetadataRestoredWith は、relative のファイルを戻すと一緒に戻る接続先（returning が真を返すもの）の
// sshc 固有の設定を、record のトランザクションの前の metadata から、いまの metadata へ戻す変更を返す。ファイルを消す操作はその設定も同じトランザクションで
// 消すので、ファイルだけを戻すと設定が欠ける。metadata 全体も、いまもファイルにある接続先の設定も
// 戻さない。あとから変えたほかの設定を巻き戻さないためである。そのトランザクションが metadata を変えていないか、戻す設定が無ければ、
// 2 つ目の戻り値は false である。
func (s *Service) hostMetadataRestoredWith(
	record storage.HistoryRecord, relative string, returning func(HostIdentity) bool,
) (storage.Change, bool, error) {
	metadataRelative := s.displayPath(s.metadata.Path())
	if relative == metadataRelative {
		return storage.Change{}, false, nil
	}
	backup := filepath.Join(record.BackupDir, filepath.FromSlash(metadataRelative))
	if _, statErr := s.workspace.FileSystem().Lstat(backup); errors.Is(statErr, fs.ErrNotExist) {
		return storage.Change{}, false, nil
	} else if statErr != nil {
		return storage.Change{}, false, statErr
	}
	contents, err := s.manager.ReadBackup(backup)
	if err != nil {
		return storage.Change{}, false, err
	}
	before, err := DecodeMetadata(contents)
	if errors.Is(err, ErrMetadataVersion) {
		// 形の違う前の schema のバックアップからは設定を読めない。ファイルだけを戻す。
		return storage.Change{}, false, nil
	}
	if err != nil {
		return storage.Change{}, false, err
	}
	stored, precondition, err := s.metadata.Load()
	if err != nil {
		return storage.Change{}, false, err
	}
	completed := WithHostsFrom(stored, before, returning)
	if len(completed.Hosts) == len(stored.Hosts) {
		return storage.Change{}, false, nil
	}
	change, err := s.metadata.Change(completed, precondition)
	return change, err == nil, err
}
