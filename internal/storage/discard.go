package storage

import (
	"errors"
	"io/fs"
	"path/filepath"
	"slices"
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
// allow は、記録が触れるパスを受け取り、控えを失ってよいかを答える。断れば、何も変えずにそのエラーを返す。
// 中身の意味を知らないこの層の代わりに、呼び出し側が、控えが唯一の写しでないことを確かめる。
//
// 控えを消す前に、破棄を始めた印（statusDiscarding）を記録に書く。印が無いまま控えの一部だけが消えた記録が
// 残ると、あとから巻き戻しを選んだときに、控えのあるファイルだけが戻って新旧の混ざった状態になる。印のある記録は
// 完了も巻き戻しもできず、もう一度破棄するか、sshcエンジンの起動（FinishInterruptedDiscards）で片付く。
//
// 印は取り消しを諦めることなので、直せば済む理由（権限など）で破棄できないときは、印を書く前に断る。
//
// 記録が触れるパスを返す。ディスクの内容をメモリに持つ側が、外から書き換えた中身を読み直すためである。
func (m *Manager) Discard(identifier string, allow func(touched []string) error) ([]string, error) {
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
	touched := record.touchedPaths()
	if record.Status == statusDiscarding {
		// 始めた破棄は、確かめ直さずに続ける。控えの一部はもう無いかもしれず、断っても取り消せるようにはならない。
		return touched, m.finishDiscard(record, journalPath)
	}
	if !record.discardable() {
		return nil, ErrCannotDiscard
	}
	if err := allow(touched); err != nil {
		return nil, err
	}
	if err := m.prepareDiscard(record); err != nil {
		return nil, err
	}
	marked := record
	marked.Status = statusDiscarding
	if err := m.writeRecord(journalPath, marked); err != nil {
		return nil, err
	}
	if err := m.removeDiscardedCopies(marked); err != nil {
		if m.keepsEveryBackup(record) {
			// 控えは全部残っている。印を外し、取り消しを選べるままにする。
			return nil, errors.Join(err, m.writeRecord(journalPath, record))
		}
		return nil, err
	}
	return touched, m.noteDiscard(marked, journalPath)
}

func (record *journalRecord) discardable() bool { return !record.DiscardBackups }

// FinishInterruptedDiscards は、途中で止まった破棄を最後まで進める。ユーザーはもう破棄を選んでいて、ほかの
// 片付け方は残っていないので、確かめずに続ける。sshcエンジンの起動で、ほかの処理が保留記録を読む前に呼ぶ。
//
// 途中で止まった破棄が無ければ、錠を取らない。ほかの sshc が書き込み中でも、起動を待たせないためである。
func (m *Manager) FinishInterruptedDiscards() error {
	if interrupted, err := m.interruptedDiscards(); err != nil || len(interrupted) == 0 {
		return err
	}
	unlock, err := m.workspace.lockMutation()
	if err != nil {
		return err
	}
	defer unlock()
	interrupted, err := m.interruptedDiscards()
	if err != nil {
		return err
	}
	var failures []error
	for _, record := range interrupted {
		failures = append(failures, m.finishDiscard(record, filepath.Join(m.journalDirectory(), record.ID+".json")))
	}
	return errors.Join(failures...)
}

func (m *Manager) interruptedDiscards() ([]journalRecord, error) {
	records, err := m.readRecords(m.journalDirectory(), refuseOtherJournalVersions)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(records, func(record journalRecord) bool { return record.Status != statusDiscarding }), nil
}

// prepareDiscard は、印を書く前に、破棄が消すもののある場所をすべて読めることを確かめ、一時ファイルを消す。
//
// 一時ファイルを先に消すのは、対象のフォルダに書けなければ、印を書かずに断れるからである。一時ファイルの無い記録は、
// 完了はできないが、控えから取り消せる。
func (m *Manager) prepareDiscard(record journalRecord) error {
	if err := m.checkTargetFoldersReadable(record); err != nil {
		return err
	}
	readOnly := func(string, bool) error { return nil }
	if err := m.visitBackupTree(filepath.Join(m.backupsDirectory(), record.ID), readOnly); err != nil {
		return err
	}
	return m.removeDiscardedTemps(record)
}

// checkTargetFoldersReadable は、一時ファイルを置いたフォルダの中を読めることを確かめる。読めないと、秘密鍵のことも
// ある一時ファイルが残っているかが分からない。
func (m *Manager) checkTargetFoldersReadable(record journalRecord) error {
	for _, entry := range m.reachableEntries(record) {
		if _, err := m.workspace.FileSystem().ReadDir(filepath.Dir(entry.Path)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
	}
	return nil
}

// finishDiscard は、印を書いた記録の破棄を最後まで進める。どこで止まっても、もう一度呼べば続きから終わる。
func (m *Manager) finishDiscard(record journalRecord, journalPath string) error {
	if err := m.removeDiscardedCopies(record); err != nil {
		return err
	}
	return m.noteDiscard(record, journalPath)
}

// removeDiscardedCopies は、記録の一時ファイルと控えを消す。
func (m *Manager) removeDiscardedCopies(record journalRecord) error {
	if err := m.removeDiscardedTemps(record); err != nil {
		return err
	}
	if err := m.removeBackupTree(filepath.Join(m.backupsDirectory(), record.ID)); err != nil {
		return err
	}
	// 消した控えが電源断のあとに戻ると、記録を失った控えとして保持の期間が過ぎるまで残る。
	return m.syncExistingDirectory(m.backupsDirectory())
}

// keepsEveryBackup は、記録が名前を持つ控えが全部残っているかを返す。ステージの途中で止まった記録は控えの名前を
// 持たないが、対象を何も変えていないので、控えが無くても取り消せる。
func (m *Manager) keepsEveryBackup(record journalRecord) bool {
	for _, entry := range record.Entries {
		if entry.Backup == "" {
			continue
		}
		if _, err := m.workspace.FileSystem().Lstat(entry.Backup); err != nil {
			return false
		}
	}
	return true
}

// removeDiscardedTemps は、対象の隣にステージした一時ファイルを消す。一時ファイルは秘密鍵の新しい中身のことも
// あるので、消えたことも永続化する。移動されたフォルダの中のものは消せない（unreachedTemps が名前を残す）。
func (m *Manager) removeDiscardedTemps(record journalRecord) error {
	reachable := record
	reachable.Entries = m.reachableEntries(record)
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

// reachableEntries は、フォルダがシンボリックリンクやファイルに置き換えられていないエントリを返す。リンクの先は sshc が
// 書いた場所ではなく、そこを消せないことで破棄が失敗し続けると、記録を片付ける手段が無くなるので、飛ばす。
func (m *Manager) reachableEntries(record journalRecord) []journalEntry {
	return slices.DeleteFunc(slices.Clone(record.Entries), func(entry journalEntry) bool {
		return !m.targetFolderRemains(filepath.Dir(entry.Path))
	})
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

// unreachedTemps は、フォルダが移動されたか置き換えられたために、消せたかを確かめられない一時ファイルのパスを返す。
// 移動先に、秘密鍵の新しい中身が残っていることがある。移動先は sshc には分からないので、元のパスで示す。
func (m *Manager) unreachedTemps(record journalRecord) []string {
	var unreached []string
	for index, entry := range record.Entries {
		directory := filepath.Dir(entry.Path)
		// 進捗より前の書き込みは、一時ファイルを rename で使い切っている。
		if entry.Action != actionWrite || index < record.Committed || m.targetFolderExists(directory) {
			continue
		}
		temp := entry.Temp
		if temp == "" {
			if record.createsDirectory(directory) {
				// ステージの途中で止まった記録では、このフォルダ自体がまだ作られていないことがある。
				continue
			}
			temp = filepath.Join(directory, temporaryPrefix+record.ID+"-*")
		}
		if !slices.Contains(unreached, temp) {
			unreached = append(unreached, temp)
		}
	}
	return unreached
}

func (m *Manager) targetFolderExists(directory string) bool {
	info, err := m.workspace.FileSystem().Lstat(directory)
	return err == nil && info.IsDir() && m.targetFolderRemains(directory)
}

// createsDirectory は、この記録が directory か、その親のフォルダを新しく作るかを返す。
func (record *journalRecord) createsDirectory(directory string) bool {
	return slices.ContainsFunc(record.Entries, func(entry journalEntry) bool {
		return entry.Action == actionMakeDir && !entry.HadPrevious && privateStateContains(entry.Path, directory)
	})
}

func (m *Manager) syncExistingDirectory(directory string) error {
	if err := m.workspace.FileSystem().SyncDir(directory); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// noteDiscard は、破棄したことを、中身を持たない記録（Note と同じ形）として履歴に残し、保留記録を消す。元に
// 戻せない操作なので、ファイルの新旧が混ざっている理由と、確かめられなかった一時ファイルを、あとからたどれるようにする。
func (m *Manager) noteDiscard(record journalRecord, journalPath string) error {
	discarded := m.now().UTC()
	note := journalRecord{
		ID: record.ID, Version: journalVersion, Operation: OperationDiscard, Status: statusCompleted,
		// 始めた時刻も破棄した時刻にする。元の変更の時刻にすると、履歴の古い所に並んで見つからない。
		StartedAt: discarded, FinishedAt: &discarded,
	}
	for _, path := range append(record.touchedPaths(), m.unreachedTemps(record)...) {
		note.Entries = append(note.Entries, journalEntry{Action: actionNote, Path: path})
	}
	note.Committed = len(note.Entries)
	// 印を書いたあとに履歴のフォルダが消されていても、破棄を終えられるようにする。
	if err := m.workspace.EnsureDirectory(m.historyDirectory()); err != nil {
		return err
	}
	return m.publishHistory(note, journalPath)
}
