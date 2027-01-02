package storage

import (
	"errors"
	"io/fs"
	"path/filepath"
	"sort"
	"strings"

	"sshc/internal/platform/nativepath"
)

const (
	backupDirectoryName = "backups"
	// BackupDirectoryName は同じ名前を公開する。このパッケージの外で、ディレクトリを
	// 自分で読まなければならない唯一の呼び出し側のためである。マスターパスワードが
	// 変わったときにすべてのバックアップを暗号化し直す処理は ReadBackup を通せない。
	// ReadBackup は、暗号化したときの鍵ではなく、サービスがいま持っている鍵で開く
	// からだ。
	BackupDirectoryName = backupDirectoryName
	// MetadataFileName は、~/.ssh/sshc にある、接続先などの設定のファイルの名前。中身は
	// application の領分だが、CLI も書くので、平文の控えを見分けるためにここに置く。
	MetadataFileName = "metadata.json"
)

// ErrBackupNotSealed は、Unseal が受け取った控えが暗号文ではないことを表す。Unseal は、鍵が
// 合わないときや暗号文が壊れているときに、これを返してはならない。
var ErrBackupNotSealed = errors.New("the backup is not sealed")

// BackupMayBePlaintext は、控え path を、暗号文でなければ平文の控えとして扱ってよいかを返す。
//
// シークレットの鍵を持たない CLI（sshc ssh と sshc run）は、変更前の中身を平文のまま控える。
// CLI が書くのは、ホスト鍵を保存する known_hosts と、検出した OS を保存する metadata.json で
// ある。~/.ssh/sshc の下のほかのファイルは鍵を持つ sshcエンジンだけが書くので、その控えが
// 暗号文でなければ壊れている。壊れた Vault の控えを平文として暗号化し直したり書き戻したり
// しないよう、そちらは含めない。
func (w *Workspace) BackupMayBePlaintext(path string) bool {
	relative, ok := nativepath.RelativeBelow(filepath.Join(w.StateDir(), backupDirectoryName), path)
	if !ok {
		return false
	}
	identifier, name, ok := strings.Cut(relative, string(filepath.Separator))
	if !ok || !validJournalIdentifier(identifier) {
		return false
	}
	original := filepath.Join(w.Root(), name)
	return !privateStateContains(w.StateDir(), original) ||
		sameJournalPath(original, filepath.Join(w.StateDir(), MetadataFileName))
}

// ReadBackup は世代バックアップをひとつ読み、それを開く。CLI が残した平文の控え
// （BackupMayBePlaintext）は、そのまま返す。
//
// 読み手はすべてここを通る。下の巻き戻しと、ファイルひとつの復元を提案する履歴
// 画面である。したがって「バックアップは暗号文である」ことを知る場所はひとつだけ
// になり、それを忘れて暗号化されたままのバイト列を誰かの設定の上に書いてしまう
// 呼び出し側は存在しない。
func (m *Manager) ReadBackup(path string) ([]byte, error) {
	if !m.validBackupReadPath(path) {
		return nil, invalidJournal("backup path is outside the expected tree")
	}
	contents, err := m.workspace.ReadTransactionFile(path)
	if err != nil {
		return nil, err
	}
	if m.Unseal == nil {
		return contents, nil
	}
	plaintext, err := m.Unseal(contents)
	if errors.Is(err, ErrBackupNotSealed) && m.workspace.BackupMayBePlaintext(path) {
		return contents, nil
	}
	// 暗号化された側も同じシークレットの写しである。開いたあとまで抱えない。
	clear(contents)
	return plaintext, err
}

func (m *Manager) validBackupReadPath(path string) bool {
	return m.validLoadedWorkspacePath(path) && m.workspace.IsBackupPath(path)
}

// IsBackupPath は、path が世代バックアップの場所（backups/<変更の ID>/ の下）かを返す。backups に
// ほかのプログラムやユーザーが置いたファイルは、sshc の書いたものではないので含めない。
func (w *Workspace) IsBackupPath(path string) bool {
	relative, ok := nativepath.RelativeBelow(filepath.Join(w.StateDir(), backupDirectoryName), path)
	if !ok {
		return false
	}
	parts := strings.Split(relative, string(filepath.Separator))
	return len(parts) >= 2 && validJournalIdentifier(parts[0])
}

func (m *Manager) discardRollbackBackups(record *journalRecord) error {
	fileSystem := m.workspace.FileSystem()
	directories := map[string]bool{}
	backupRoot := filepath.Join(m.workspace.StateDir(), backupDirectoryName, record.ID)
	for index := range record.Entries {
		backup := record.Entries[index].Backup
		if backup == "" {
			continue
		}
		if err := fileSystem.Remove(backup); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		// 前の片付けが途中で止まっていると、控えのディレクトリごともう無いことがある。記録はそれでも控えの
		// 場所を持つので、無いディレクトリを同期できないことを失敗にすると、完了が二度と通らない。
		if err := fileSystem.SyncDir(filepath.Dir(backup)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			return err
		}
		record.Entries[index].Backup = ""
		for directory := filepath.Dir(backup); privateStateContains(backupRoot, directory); directory = filepath.Dir(directory) {
			directories[directory] = true
			if sameJournalPath(directory, backupRoot) {
				break
			}
		}
	}
	ordered := make([]string, 0, len(directories))
	for directory := range directories {
		ordered = append(ordered, directory)
	}
	sort.Slice(ordered, func(i, j int) bool { return len(ordered[i]) > len(ordered[j]) })
	for _, directory := range ordered {
		// 控えのファイルは上で消したので、ここでは空になったディレクトリだけを消す。
		// 消せなかったディレクトリは、エラーの種類によらず残して先へ進む。ここは
		// 完了か巻き戻しを記録に書く finish の後片付けで、失敗を返すとその記録が
		// 書かれずに止まる。中に何かが残っていても、再帰削除に広げて巻き込まない。
		_ = fileSystem.Remove(directory)
	}
	return nil
}
