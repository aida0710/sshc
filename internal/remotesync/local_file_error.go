package remotesync

import (
	"errors"
	"fmt"
	"io/fs"
	"syscall"

	"sshc/internal/storage"
)

// このマシンのファイルが原因で同期できない理由。リモートやスナップショットの失敗とは違い、
// 直すのは LocalFileError が示す1つのファイルか、除外設定である。
var (
	// ErrLocalPathUnportable は、送る対象のファイルが、同期するOSのどれかで同じ名前として
	// 再現できない名前を持つことを報告する。受け取ったスナップショットの検証の失敗
	// （ErrUnsafePath）とは分ける。
	ErrLocalPathUnportable = errors.New("a local file to synchronize has a name that is not portable")
	// ErrLocalFileTooLarge は、同期の対象のファイルが storage.PayloadLimit を超えることを
	// 報告する。スナップショット全体の上限（ErrSnapshotTooLarge）とは分ける。
	ErrLocalFileTooLarge = errors.New("a local file to synchronize is larger than the supported maximum")
	// ErrLocalPathUnreadable は、同期の対象のファイルかフォルダを読む権限が無いことを報告する。
	// 無いものとして飛ばすと、ほかのマシンから削除することになるので、同期を止める。
	ErrLocalPathUnreadable = errors.New("a local file or folder to synchronize cannot be read")
	// ErrLocalPathBlocked は、同期するファイルの場所に、シンボリックリンクやフォルダなど、
	// 通常のファイルとして読み書きできないものがあることを報告する。
	ErrLocalPathBlocked = errors.New("something other than a regular file is in the place of a file to synchronize")
)

// LocalFileError は、上の理由のどれかを、原因のファイルかフォルダと一緒に報告する。Path は
// ワークスペースからの相対パスで、ユーザーが直すものを画面に示すために持つ。
type LocalFileError struct {
	Path   string
	Reason error
}

func (e *LocalFileError) Error() string { return fmt.Sprintf("%v: %s", e.Reason, e.Path) }

func (e *LocalFileError) Unwrap() error { return e.Reason }

// namingLocalFile は、relative を読めなかった理由 err が、そのファイルを直せば解けるものなら、
// どのファイルかを示す失敗に変える。ほかの理由はそのまま返す。
func namingLocalFile(err error, relative string) error {
	switch {
	case errors.Is(err, storage.ErrFileTooLarge):
		return &LocalFileError{Path: relative, Reason: ErrLocalFileTooLarge}
	case errors.Is(err, fs.ErrPermission):
		return &LocalFileError{Path: relative, Reason: ErrLocalPathUnreadable}
	// ENOTDIR は、途中のフォルダの場所にファイルがあるとき。
	case errors.Is(err, storage.ErrSymlinkPath), errors.Is(err, storage.ErrNotRegularFile), errors.Is(err, syscall.ENOTDIR):
		return &LocalFileError{Path: relative, Reason: ErrLocalPathBlocked}
	default:
		return err
	}
}
