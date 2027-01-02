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

// DiscardCheck は、破棄すると変更前の控えを失う対象のパスを受け取り、失ってよいかを答える。断るときは理由を返す。中身の
// 意味を知らないこの層の代わりに、呼び出し側が、控えが唯一の写しでないことを確かめる。
type DiscardCheck func(losing []string) error

// Discard は、中断した変更 identifier の記録を、対象のファイルに触れずに片付ける。完了も巻き戻しもできない記録
// （対象を中断のあとに外から書き換えたものなど）から、次の変更を保存できる状態へ戻る手段である。消すのは、
// 控えと、ステージした一時ファイルと、記録である。控えを消すので、破棄は元に戻せない。
//
// 何かを消す前に、破棄を始めた印（statusDiscarding）を記録に書く。印が無いまま控えの一部だけが消えた記録が
// 残ると、あとから巻き戻しを選んだときに、控えのあるファイルだけが戻って新旧の混ざった状態になる。印のある記録は
// 完了も巻き戻しもできず、もう一度破棄するか、sshcエンジンの起動（FinishInterruptedDiscards）で片付く。
//
// 印は完了と取り消しを諦めることなので、直せば済む理由（権限など）で破棄できないときは、何も消さず、印を書く前に断る。
//
// allow が断れば、何も変えずにそのエラーを返す。途中で止まった破棄の続きでも、まだ残っている控えについて尋ねる。
//
// 記録が触れるパスを返す。ディスクの内容をメモリに持つ側が、外から書き換えた中身を読み直すためである。
func (m *Manager) Discard(identifier string, allow DiscardCheck) ([]string, error) {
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
	if err := allow(m.discardLoses(record)); err != nil {
		return nil, err
	}
	touched := record.touchedPaths()
	if record.Status == statusDiscarding {
		return touched, m.finishDiscard(record, journalPath)
	}
	staged, err := m.checkDiscardReach(record)
	if err != nil {
		return nil, err
	}
	marked := m.markForDiscard(record, staged)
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

// discardLoses は、破棄すると変更前の控えを失う対象のパスを返す。まだ始めていない破棄では、控えの名前を持たない記録
// （ステージの途中で止まったもの）もあるので、触れるパスを全部挙げる。途中で止まった破棄では、控えが残っているものだけを
// 挙げる。もう無い控えは、破棄を断っても戻らない。
func (m *Manager) discardLoses(record journalRecord) []string {
	if record.Status != statusDiscarding {
		return record.touchedPaths()
	}
	var losing []string
	for _, entry := range record.Entries {
		backup, ok := m.backupPathOf(record.ID, entry.Path)
		if !ok {
			continue
		}
		if _, err := m.workspace.FileSystem().Lstat(backup); !errors.Is(err, fs.ErrNotExist) {
			losing = append(losing, entry.Path)
		}
	}
	return losing
}

// FinishInterruptedDiscards は、途中で止まった破棄を最後まで進める。ユーザーはもう破棄を選んでいて、ほかの
// 片付け方は残っていないので、尋ねずに続ける。sshcエンジンの起動で、ほかの処理が保留記録を片付ける前に呼ぶ。
//
// allow が断った記録は、控えを残したまま飛ばす。起動のときはまだ確かめられないことがあり、失敗ではない。History から
// 破棄を続けられる。
//
// 途中で止まった破棄が無ければ、錠を取らない。ほかの sshc が書き込み中でも、起動を待たせないためである。
func (m *Manager) FinishInterruptedDiscards(allow DiscardCheck) error {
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
		if allow(m.discardLoses(record)) != nil {
			continue
		}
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

// checkDiscardReach は、破棄が消すものを全部消せることを、何も消さずに確かめる。見つけた一時ファイルを返す。
//
// 一部を消してから断ると、残りの片付け方が減る。一時ファイルが1つ欠ければ完了できず、控えを取らない変更は、もともと
// 取り消せないので、どちらもできなくなる。
func (m *Manager) checkDiscardReach(record journalRecord) ([]string, error) {
	if err := m.checkTargetsReadable(record); err != nil {
		return nil, err
	}
	readOnly := func(string, bool) error { return nil }
	if err := m.visitBackupTree(filepath.Join(m.backupsDirectory(), record.ID), readOnly); err != nil {
		return nil, err
	}
	staged, err := m.leftoverTemps(m.reachablePart(record))
	if err != nil {
		return nil, err
	}
	return staged, m.checkRemovable(record.ID, staged)
}

// checkTargetsReadable は、対象のファイルをどれも読めることを確かめる。読めないだけなら、権限を戻せば、取り消すか完了
// できることがある。元に戻せない破棄は、それまで断る。
func (m *Manager) checkTargetsReadable(record journalRecord) error {
	for _, entry := range record.Entries {
		if _, err := m.targetState(entry); err != nil {
			return err
		}
	}
	return nil
}

// checkRemovable は、paths のあるフォルダに書けることを、空のファイルを作って消して確かめる。権限の値だけでは、持ち主の
// 違うフォルダや読み取り専用のディスクを見分けられない。途中で止まっても、名前が記録の ID で始まるので、復旧が消す。
func (m *Manager) checkRemovable(identifier string, paths []string) error {
	fileSystem := m.workspace.FileSystem()
	checked := map[string]bool{}
	for _, path := range paths {
		directory := filepath.Dir(path)
		if checked[directory] {
			continue
		}
		checked[directory] = true
		probe, err := fileSystem.WriteTemp(directory, temporaryPrefix+identifier+"-", FilePermission, nil)
		if err != nil {
			return err
		}
		if err := fileSystem.Remove(probe); err != nil {
			return err
		}
	}
	return nil
}

// markForDiscard は、破棄を始めた印を付けた記録を返す。一時ファイルの名前は、消せたかを確かめられないものだけを残す
// （noteDiscard が履歴に写す）。消したあとでは、移動されたものと見分けられないので、消す前に決める。staged は、消せる所に
// ある一時ファイルである。
//
// 残すのは、まだ書いていないはずなのに、対象の隣に一時ファイルが無いものである。フォルダが移動されていると、移動先に、
// 秘密鍵の新しい中身が残っていることがある。移動先は sshc には分からないので、元のパスで示す。
func (m *Manager) markForDiscard(record journalRecord, staged []string) journalRecord {
	marked := record
	marked.Status = statusDiscarding
	marked.Entries = slices.Clone(record.Entries)
	firstUnwritten := m.firstUnwrittenEntry(record)
	for index := range marked.Entries {
		entry := &marked.Entries[index]
		directory := filepath.Dir(entry.Path)
		switch {
		case entry.Action != actionWrite || index < record.Committed || slices.Contains(staged, entry.Temp):
			entry.Temp = ""
		case !m.targetFolderExists(directory):
			if entry.Temp == "" && !record.createsDirectory(directory) {
				// ステージの途中で止まった記録は、一時ファイルの名前を持たない。名前の始まりを残す。この変更が作る
				// フォルダは、まだ作られていないことがあるので残さない。
				entry.Temp = filepath.Join(directory, temporaryPrefix+record.ID+"-*")
			}
		case index < firstUnwritten && !m.previousFileIsGone(*entry):
			// 書き終えていて、rename が一時ファイルを使い切った。
			entry.Temp = ""
		}
	}
	return marked
}

// firstUnwrittenEntry は、まだ書いていないと言い切れる、いちばん前のエントリの番号を返す。書き込みは記録の順に進むので、
// それより後ろも書いていない。
func (m *Manager) firstUnwrittenEntry(record journalRecord) int {
	first := len(record.Entries)
	for index := len(record.Entries) - 1; index >= 0; index-- {
		evidence, err := m.entryEvidence(record.Entries[index])
		if err != nil {
			continue
		}
		if evidence == evidenceApplied {
			break
		}
		if evidence == evidenceUnapplied {
			first = index
		}
	}
	return first
}

// previousFileIsGone は、変更の前からあったファイルが無くなっているかを返す。フォルダを移動して同じ名前で作り直すと、
// こうなる。
func (m *Manager) previousFileIsGone(entry journalEntry) bool {
	_, err := m.workspace.FileSystem().Lstat(entry.Path)
	return entry.HadPrevious && errors.Is(err, fs.ErrNotExist)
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
// あるので、消えたことも永続化する。
func (m *Manager) removeDiscardedTemps(record journalRecord) error {
	reachable := m.reachablePart(record)
	// 記録が名前を持つ一時ファイルも、ID で始まる名前で対象の隣にある（validateLoadedJournalEntry）ので、ここで消える。
	if err := m.removeLeftoverTemps(reachable); err != nil {
		return err
	}
	for _, entry := range reachable.Entries {
		if err := m.syncExistingDirectory(filepath.Dir(entry.Path)); err != nil {
			return err
		}
	}
	return nil
}

// reachablePart は、フォルダがシンボリックリンクやファイルに置き換えられていないエントリだけを持つ記録を返す。リンクの
// 先は sshc が書いた場所ではなく、そこを消せないことで破棄が失敗し続けると、記録を片付ける手段が無くなるので、飛ばす。
func (m *Manager) reachablePart(record journalRecord) *journalRecord {
	record.Entries = slices.DeleteFunc(slices.Clone(record.Entries), func(entry journalEntry) bool {
		return !m.targetFolderRemains(filepath.Dir(entry.Path))
	})
	return &record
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

// targetFolderExists は、directory が、置き換えられずに今もあるかを返す。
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

// noteDiscard は、印を付けた記録 record の破棄が済んだことを、中身を持たない記録（Note と同じ形）として履歴に残し、保留記録を消す。元に
// 戻せない操作なので、ファイルの新旧が混ざっている理由と、確かめられなかった一時ファイルを、あとからたどれるようにする。
func (m *Manager) noteDiscard(record journalRecord, journalPath string) error {
	discarded := m.now().UTC()
	note := journalRecord{
		ID: record.ID, Version: journalVersion, Operation: OperationDiscard, Status: statusCompleted,
		// 始めた時刻も破棄した時刻にする。元の変更の時刻にすると、履歴の古い所に並んで見つからない。
		StartedAt: discarded, FinishedAt: &discarded,
	}
	paths := record.touchedPaths()
	for _, entry := range record.Entries {
		// ステージの途中で止まった記録では、同じフォルダの一時ファイルが同じ名前の始まりになる。
		if entry.Temp != "" && !slices.Contains(paths, entry.Temp) {
			paths = append(paths, entry.Temp)
		}
	}
	for _, path := range paths {
		note.Entries = append(note.Entries, journalEntry{Action: actionNote, Path: path})
	}
	note.Committed = len(note.Entries)
	// 印を書いたあとに履歴のフォルダが消されていても、破棄を終えられるようにする。
	if err := m.workspace.EnsureDirectory(m.historyDirectory()); err != nil {
		return err
	}
	return m.publishHistory(note, journalPath)
}
