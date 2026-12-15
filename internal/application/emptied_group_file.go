package application

import (
	"bytes"

	"sshc/internal/storage"
)

// leavesEmptyGroupFile は、接続先を抜いた結果（updated）、グループのフォルダのファイルに何も残らないかを
// 報告する。sshc は接続先ごとにファイルを作るので、最後の接続先を消す・移すと空のファイルが残る。空の
// ファイルは一覧に出ず、グループを消すと connections/ の直下へ移って注意になるので、同じ保存で消す。
// グループの外のファイルは、ユーザーが Include 行で名指ししていることがあるので、空になっても残す。
func leavesEmptyGroupFile(relative string, updated []byte) bool {
	if _, inGroup := GroupOfPath(relative); !inGroup {
		return false
	}
	return len(bytes.TrimSpace(updated)) == 0
}

// emptiedFile は、接続先を抜いて空になる、いまディスクにあるファイルである。
type emptiedFile struct {
	absolute string
	relative string
	// previous は、いまのディスクの中身。保存の直前に照合し、History から戻すバックアップにもなる。
	previous []byte
}

// appendEmptiedFileRemoval は、空になるファイルを書き換える代わりに消す。
func (prepared *planned) appendEmptiedFileRemoval(file emptiedFile) {
	prepared.removals = append(prepared.removals, storage.Removal{
		Path:         file.absolute,
		Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(file.previous)},
		Backup:       true,
	})
	prepared.preview.Diffs = append(prepared.preview.Diffs, BuildFileDiff(file.relative, file.previous, nil))
}
