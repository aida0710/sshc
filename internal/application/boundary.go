package application

import (
	"errors"

	"sshc/internal/secret"
	"sshc/internal/storage"
)

// このパッケージが外へ出しうるエラーの用語。
var (
	// ErrUnknownTransaction は、指定された取引が見つからないことを報告する。
	ErrUnknownTransaction = storage.ErrUnknownTransaction
	// ErrDirectoryNotEmpty は、中身のあるディレクトリの削除を断る。
	ErrDirectoryNotEmpty = storage.ErrDirectoryNotEmpty
	// ErrOutsideWorkspace は、~/.ssh の外を指す表記を断る。
	ErrOutsideWorkspace = storage.ErrOutsideWorkspace
	// ErrSymlinkPath は、シンボリックリンクを経由する表記を断る。
	ErrSymlinkPath = storage.ErrSymlinkPath
	// ErrNotRegularFile は、通常ファイルでないものへの書き込みを断る。
	ErrNotRegularFile = storage.ErrNotRegularFile
	// ErrMissingDirectory は、置き場が無いことを報告する。
	ErrMissingDirectory = storage.ErrMissingDirectory
	// ErrNotDirectory は、ディレクトリでないものをディレクトリとして扱う要求を断る。
	ErrNotDirectory = storage.ErrNotDirectory
	// ErrWorkspaceBusy は、別の sshc が workspace の lock を持ち続けていて書き込めないことを報告する。
	ErrWorkspaceBusy = storage.ErrWorkspaceBusy
	// ErrPendingTransaction は、中断した変更が残っていて、復旧するまで書き込めないことを報告する。
	// ErrWorkspaceBusy を包むので、両方を見分けるときはこちらを先に判定する。
	ErrPendingTransaction = storage.ErrPendingTransaction
	// ErrRecoveryTargetChanged は、中断した変更のファイルが、変更前とも変更後とも違う中身になっていて、完了も
	// 取り消しもできないことを報告する。
	ErrRecoveryTargetChanged = storage.ErrRecoveryStateUnknown
	// ErrStoredVaultUnopenable は、ディスクの Vault を、いま使っている鍵で開けないことを報告する。
	ErrStoredVaultUnopenable = secret.ErrStoredVaultUnopenable
	// ErrFileTooLarge は、読み書きするファイルが扱える大きさを超えていることを報告する。
	ErrFileTooLarge = storage.ErrFileTooLarge
)

// IsExternalChange は、読んだときと書くときで中身が変わっていたことを報告する。
func IsExternalChange(err error) bool {
	var conflict *storage.ConflictError
	return errors.As(err, &conflict)
}

// IsRecoveryRefusal は、中断した変更の記録が、求めた片付け方（完了・取り消し・破棄）を受け付けない状態にあることを
// 報告する。
func IsRecoveryRefusal(err error) bool {
	for _, refusal := range []error{
		storage.ErrCannotComplete, storage.ErrCannotRollback, storage.ErrCannotDiscard,
		storage.ErrIrreversibleChange, storage.ErrIrreversibleRemoval,
	} {
		if errors.Is(err, refusal) {
			return true
		}
	}
	return false
}
