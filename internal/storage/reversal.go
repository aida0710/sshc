package storage

import (
	"errors"
	"io/fs"
)

// ErrChangeNotReversible は、完了した変更を逆にできないことを表す。控えを残さなかった削除と置き換え
// （秘密鍵の恒久削除など）と、控えを捨てた変更は、前の中身がどこにも無い。
var ErrChangeNotReversible = errors.New("the change kept no copy of what it replaced and cannot be undone")

// ChangeReversal は、完了した変更1つと、それをまるごと逆にする要求である。
type ChangeReversal struct {
	// Operation は、逆にする変更の操作名である。どの種類の変更を逆にしてよいかは呼び出し側が決める。
	Operation string
	// Request は、変更を逆にする要求である。Operation と Validation は呼び出し側が決める。
	Request Request
}

// Reversal は、完了した変更 identifier をまるごと逆にする要求を組み立てる。読むだけで、何も書かない。
//
// 各パスの前提は、その変更の直後の状態にする。変更のあとでどれかのパスを変えていれば、Commit は
// ConflictError で断り、何も書かない。あとの変更を黙って巻き戻さないためである。
func (m *Manager) Reversal(identifier string) (ChangeReversal, error) {
	record, err := m.completedRecord(identifier)
	if err != nil {
		return ChangeReversal{}, err
	}
	if record.DiscardBackups {
		return ChangeReversal{}, ErrChangeNotReversible
	}
	reversal := ChangeReversal{Operation: record.Operation}
	for _, entry := range record.Entries {
		if err := m.addReversalOf(&reversal.Request, entry); err != nil {
			return ChangeReversal{}, err
		}
	}
	return reversal, nil
}

// completedRecord は、履歴にある完了した変更 identifier の記録を読む。取り消した（巻き戻した）変更は、
// 逆にするものが無いので無い記録と同じに扱う。
func (m *Manager) completedRecord(identifier string) (journalRecord, error) {
	record, _, err := m.readRecord(m.historyDirectory(), identifier)
	if err != nil {
		return journalRecord{}, err
	}
	if record.Status != statusCompleted {
		return journalRecord{}, ErrUnknownTransaction
	}
	return record, nil
}

// addReversalOf は、適用済みのエントリ1つを逆にする操作を request に足す。
func (m *Manager) addReversalOf(request *Request, entry journalEntry) error {
	switch entry.Action {
	case actionNote:
		return nil
	case actionMakeDir:
		if !entry.HadPrevious {
			request.RemoveDirectories = append(request.RemoveDirectories, DirectoryRemoval{Path: entry.Path})
		}
		return nil
	case actionRemoveDir:
		request.Directories = append(request.Directories, DirectoryCreate{Path: entry.Path})
		return nil
	case actionMove:
		request.Moves = append(request.Moves, Move{From: entry.Target, To: entry.Path, Precondition: Precondition{Exists: true, Digest: entry.Digest}})
		return nil
	case actionRemove:
		previous, err := m.previousContents(entry)
		if err != nil {
			return err
		}
		request.Changes = append(request.Changes, Change{Path: entry.Path, Contents: previous, Mode: ownerOnlyMode(entry.Mode)})
		return nil
	case actionWrite:
		return m.addReversalOfWrite(request, entry)
	}
	return invalidJournal("unknown action in a completed change")
}

// addReversalOfWrite は、書き込み1つを逆にする。新しく作ったファイルは消し、置き換えたファイルは前の中身に戻す。
// 中身もモードも変えなかった書き込み（metadata を毎回書き足すもの）は、戻すものが無い。
func (m *Manager) addReversalOfWrite(request *Request, entry journalEntry) error {
	written := Precondition{Exists: true, Digest: entry.Digest}
	if !entry.HadPrevious {
		request.Removals = append(request.Removals, Removal{Path: entry.Path, Precondition: written, Backup: true})
		return nil
	}
	if entry.noOpWrite() {
		return nil
	}
	previous, err := m.previousContents(entry)
	if err != nil {
		return err
	}
	request.Changes = append(request.Changes, Change{Path: entry.Path, Contents: previous, Precondition: written, Mode: ownerOnlyMode(entry.PreviousMode)})
	return nil
}

// previousContents は、エントリが置き換えるか消す前の中身を、その変更の控えから読む。控えを保持の範囲から
// 外して消したあとは、逆にできない。
func (m *Manager) previousContents(entry journalEntry) ([]byte, error) {
	if entry.NoBackup || entry.Backup == "" {
		return nil, ErrChangeNotReversible
	}
	contents, err := m.ReadBackup(entry.Backup)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, ErrChangeNotReversible
	}
	return contents, err
}

// ownerOnlyMode は、戻すファイルに付けるモードである。Change が選べるのは持ち主だけの2つなので、それ以外の
// モードだったファイルは、Commit の既定（持ち主だけが読み書きできる）で戻す。
func ownerOnlyMode(mode uint32) fs.FileMode {
	switch fs.FileMode(mode) {
	case FilePermission, DirectoryPermission:
		return fs.FileMode(mode)
	}
	return 0
}
