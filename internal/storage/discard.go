package storage

import (
	"errors"
	"io/fs"
	"path/filepath"
)

// OperationDiscard は、履歴に残す、中断した変更の記録の破棄の操作名である。
const OperationDiscard = "history.discard"

// ErrCannotDiscard は、控えを捨てる変更（マスターパスワードの変更）の記録の破棄を断る。その控えは、前の鍵で
// 暗号化したファイルを開ける唯一の写しで、消すと、まだ前の鍵のままのファイルを二度と開けなくなる。
var ErrCannotDiscard = errors.New("discarding this interrupted change would remove the only copies that open its files")

// Discard は、中断した変更 identifier の記録を、対象のファイルに触れずに片付ける。完了も巻き戻しもできない記録
// （対象を中断のあとに外から書き換えたものなど）から、次の変更を保存できる状態へ戻る手段である。消すのは、
// 控えと、ステージした一時ファイルと、記録である。控えを消すので、破棄は元に戻せない。
//
// 何かを消す前に、破棄を始めた印（statusDiscarding）を記録に書く。印が無いまま控えの一部だけが消えた記録が
// 残ると、あとから巻き戻しを選んだときに、控えのあるファイルだけが戻って新旧の混ざった状態になる。印のある記録は
// 完了も巻き戻しもできず、もう一度破棄するか、sshcエンジンの起動（FinishInterruptedDiscards）で片付く。
//
// 記録が触れるパスを返す。ディスクの内容をメモリに持つ側が、外から書き換えた中身を読み直すためである。
func (m *Manager) Discard(identifier string) ([]string, error) {
	unlock, err := m.workspace.lockMutation()
	if err != nil {
		return nil, err
	}
	defer unlock()

	// 対象の状態から進捗を数え直す loadPending は通さない。判別できない記録を断るので、破棄できなくなる。
	record, journalPath, err := m.readPendingRecord(identifier)
	if err != nil {
		return nil, err
	}
	if !record.discardable() {
		return nil, ErrCannotDiscard
	}
	record.Status = statusDiscarding
	if err := m.writeRecord(journalPath, record); err != nil {
		return nil, err
	}
	return record.touchedPaths(), m.finishDiscard(record, journalPath)
}

func (record *journalRecord) discardable() bool { return !record.DiscardBackups }

// FinishInterruptedDiscards は、途中で止まった破棄を最後まで進める。ユーザーはもう破棄を選んでいて、ほかの
// 片付け方は残っていないので、確かめずに続ける。sshcエンジンの起動で、ほかの処理が保留記録を読む前に呼ぶ。
func (m *Manager) FinishInterruptedDiscards() error {
	unlock, err := m.workspace.lockMutation()
	if err != nil {
		return err
	}
	defer unlock()
	records, err := m.readRecords(m.journalDirectory(), refuseOtherJournalVersions)
	if err != nil {
		return err
	}
	var failures []error
	for _, record := range records {
		if record.Status == statusDiscarding {
			failures = append(failures, m.finishDiscard(record, filepath.Join(m.journalDirectory(), record.ID+".json")))
		}
	}
	return errors.Join(failures...)
}

// finishDiscard は、印を書いた記録の一時ファイルと控えを消し、破棄したことを履歴に残して、記録を消す。どこで
// 止まっても、もう一度呼べば続きから終わる。
func (m *Manager) finishDiscard(record journalRecord, journalPath string) error {
	if err := m.removeDiscardedTemps(record); err != nil {
		return err
	}
	if err := m.removeBackupTree(filepath.Join(m.backupsDirectory(), record.ID)); err != nil {
		return err
	}
	// 消した控えが電源断のあとに戻ると、記録を失った控えとして保持の期間が過ぎるまで残る。
	if err := m.syncExistingDirectory(m.backupsDirectory()); err != nil {
		return err
	}
	return m.publishHistory(m.discardNote(record), journalPath)
}

// removeDiscardedTemps は、対象の隣にステージした一時ファイルを消す。一時ファイルは秘密鍵の新しい中身のことも
// あるので、消えたことも永続化する。
//
// シンボリックリンクやファイルに置き換えられたフォルダは飛ばす。リンクの先は sshc が書いた場所ではなく、そこを
// 消せないことで破棄が失敗し続けると、記録を片付ける手段が無くなる。
func (m *Manager) removeDiscardedTemps(record journalRecord) error {
	reachable := record
	reachable.Entries = nil
	for _, entry := range record.Entries {
		if m.targetFolderRemains(filepath.Dir(entry.Path)) {
			reachable.Entries = append(reachable.Entries, entry)
		}
	}
	// 記録が名前を持つ一時ファイルも、ID で始まる名前で対象の隣にある（validateLoadedJournalEntry）ので、ここで消える。
	if err := m.removeLeftoverTemps(&reachable); err != nil {
		return err
	}
	for _, entry := range reachable.Entries {
		if err := m.syncExistingDirectory(filepath.Dir(entry.Path)); err != nil {
			return err
		}
	}
	return nil
}

// targetFolderRemains は、ワークスペースの根から directory までに、フォルダでないものへ置き換えられた所が無いかを
// 返す。無くなったフォルダは、消すものも無いので置き換えとは数えない。
func (m *Manager) targetFolderRemains(directory string) bool {
	for path := directory; !sameJournalPath(path, m.workspace.Root()); path = filepath.Dir(path) {
		if info, err := m.workspace.FileSystem().Lstat(path); err == nil && !info.IsDir() {
			return false
		}
	}
	return true
}

func (m *Manager) syncExistingDirectory(directory string) error {
	if err := m.workspace.FileSystem().SyncDir(directory); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// discardNote は、破棄した変更のファイルを並べた、中身を持たない履歴の記録（Note と同じ形）を返す。元に戻せない
// 操作なので、ファイルの新旧が混ざっている理由をあとからたどれるようにする。
func (m *Manager) discardNote(record journalRecord) journalRecord {
	discarded := m.now().UTC()
	note := journalRecord{
		ID: record.ID, Version: journalVersion, Operation: OperationDiscard, Status: statusCompleted,
		// 始めた時刻も破棄した時刻にする。元の変更の時刻にすると、履歴の古い所に並んで見つからない。
		StartedAt: discarded, FinishedAt: &discarded,
	}
	for _, path := range record.touchedPaths() {
		note.Entries = append(note.Entries, journalEntry{Action: actionNote, Path: path})
	}
	note.Committed = len(note.Entries)
	return note
}
