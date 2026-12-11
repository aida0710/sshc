package sshclient

import (
	"context"
	"io"
	"io/fs"
	"os"

	sshcSFTP "sshc/internal/sftp"
)

// remoteFiles は、接続先のファイルを、SFTP で claudecode のファイルの口（claudecode.WritableFiles）から読み書き
// する。要求ごとに作り、一覧を読むのを要求の ctx で止められるようにする。
type remoteFiles struct {
	ctx    context.Context
	client *sshcSFTP.Client
}

const (
	// remoteDirectoryMode と remoteFileMode は、Claude Code に渡す画像を置くフォルダとファイルの権限である。
	// このマシンに置くときと同じく、ユーザーだけが使える。
	remoteDirectoryMode fs.FileMode = 0o700
	remoteFileMode      fs.FileMode = 0o600
)

func (f remoteFiles) Stat(path string) (fs.FileInfo, error) { return f.client.Stat(path) }

func (f remoteFiles) ReadDir(path string) ([]fs.FileInfo, error) {
	return f.client.ReadDir(f.ctx, path)
}

func (f remoteFiles) OpenAt(path string, offset int64) (io.ReadCloser, error) {
	return f.client.OpenRange(path, offset)
}

// MakeDirectory は、フォルダを作り、ユーザーだけが使える権限にする。SFTP で作るフォルダの権限は、接続先の umask
// で決まるからである。
func (f remoteFiles) MakeDirectory(path string) error {
	if err := f.client.Mkdir(path); err != nil {
		return err
	}
	return f.client.Chmod(path, remoteDirectoryMode)
}

// CreateExclusive は、無いファイルだけを作り、中身を書く前に、ユーザーだけが読み書きできる権限にする。
func (f remoteFiles) CreateExclusive(path string) (io.WriteCloser, error) {
	file, err := f.client.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if err != nil {
		return nil, err
	}
	if err := f.client.Chmod(path, remoteFileMode); err != nil {
		_ = file.Close()
		_ = f.client.Remove(path)
		return nil, err
	}
	return file, nil
}

func (f remoteFiles) Remove(path string) error { return f.client.Remove(path) }
