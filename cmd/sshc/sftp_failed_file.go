package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
)

// sftpLocalFileError は、手元のマシンのファイルかフォルダの操作の失敗である。失敗した場所で
// localFileFailure が包む。受け取った側がエラーの型で見分けると、エンジンへの接続や handoff の
// 読み取りの失敗も手元のファイルの失敗に見える。
type sftpLocalFileError struct {
	path string
	err  error
}

// Error は、ユーザーが指定したパスと理由だけを述べる。os のエラーは、get が書く一時ファイルの
// 名前や、保存先のフォルダから数えたパスを含むので、そのままでは出さない。
func (failure sftpLocalFileError) Error() string {
	reason := failure.err
	var pathError *fs.PathError
	var linkError *os.LinkError
	switch {
	case errors.As(failure.err, &pathError):
		reason = pathError.Err
	case errors.As(failure.err, &linkError):
		reason = linkError.Err
	}
	return fmt.Sprintf("%s: %v", failure.path, reason)
}

func (failure sftpLocalFileError) Unwrap() error { return failure.err }

// localFileFailure は、手元の path の操作が err で失敗したことを表す。err が nil なら nil を返す。
func localFileFailure(path string, err error) error {
	if err == nil {
		return nil
	}
	return sftpLocalFileError{path: path, err: err}
}

// localSourceFailure は、送る元の path を読めなかった err を、無いこととそのほかの失敗に分ける。
func localSourceFailure(path string, err error) error {
	if errors.Is(err, fs.ErrNotExist) {
		return fmt.Errorf("%w: %w", errSFTPLocalMissing, err)
	}
	return localFileFailure(path, err)
}

// sftpFailedFile は、どのファイルかフォルダで止まったかを、失敗に添える。-r では転送の行を
// 先に全部書くので、失敗の種別だけではどれか分からない。
type sftpFailedFile struct {
	file string
	err  error
}

func (failure sftpFailedFile) Error() string { return fmt.Sprintf("%s: %v", failure.file, failure.err) }

func (failure sftpFailedFile) Unwrap() error { return failure.err }

// stoppedAtRemote は、接続先のファイルかフォルダ remotePath で止まったことを err に添える。
// err が nil なら nil を返す。
func stoppedAtRemote(alias, remotePath string, err error) error {
	return stoppedAt(alias+":"+remotePath, err)
}

// stoppedAt は、file で止まったことを err に添える。err が nil なら nil を返す。
func stoppedAt(file string, err error) error {
	if err == nil {
		return nil
	}
	return sftpFailedFile{file: file, err: err}
}
