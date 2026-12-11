package claudecode

import (
	"io"
	"io/fs"
	"os"
)

// Files は、Claude Code のファイルを読む口である。sshc エンジンのマシンのファイルを読む LocalFiles と、SSH の
// 接続先のファイルを SFTP で読むもの（sshclient が作る）の2つがある。
//
// パスは / で区切る。記録を読むのは、Linux と macOS のローカルシェルと、Linux の接続先だけである。
type Files interface {
	// Stat は、path のファイルの情報を返す。シンボリックリンクはたどる。
	Stat(path string) (fs.FileInfo, error)
	// ReadDir は、フォルダ path の項目を返す。
	ReadDir(path string) ([]fs.FileInfo, error)
	// OpenAt は、path のファイルを開き、位置 offset から読むものを返す。
	OpenAt(path string, offset int64) (io.ReadCloser, error)
}

// WritableFiles は、Claude Code に渡す画像を書くこともできる Files である。
type WritableFiles interface {
	Files
	// MakeDirectory は、フォルダ path を、ユーザーだけが使える権限（0700）で作る。親のフォルダは作らない。
	MakeDirectory(path string) error
	// CreateExclusive は、まだ無いファイル path を、ユーザーだけが読み書きできる権限（0600）で作る。中身は、
	// 権限を決めたあとに書く。
	CreateExclusive(path string) (io.WriteCloser, error)
	Remove(path string) error
}

// LocalFiles は、sshc エンジンのマシンのファイルを読み書きする。
type LocalFiles struct{}

func (LocalFiles) Stat(path string) (fs.FileInfo, error) { return os.Stat(path) }

func (LocalFiles) ReadDir(path string) ([]fs.FileInfo, error) {
	entries, err := os.ReadDir(path)
	if err != nil {
		return nil, err
	}
	infos := make([]fs.FileInfo, 0, len(entries))
	for _, entry := range entries {
		// 一覧を読んだあとに消えた項目は、無かったものとする。
		if info, err := entry.Info(); err == nil {
			infos = append(infos, info)
		}
	}
	return infos, nil
}

func (LocalFiles) OpenAt(path string, offset int64) (io.ReadCloser, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	if _, err := file.Seek(offset, io.SeekStart); err != nil {
		_ = file.Close()
		return nil, err
	}
	return file, nil
}

func (LocalFiles) MakeDirectory(path string) error { return os.Mkdir(path, 0o700) }

func (LocalFiles) CreateExclusive(path string) (io.WriteCloser, error) {
	return os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
}

func (LocalFiles) Remove(path string) error { return os.Remove(path) }

// readBounded は、path のファイルを、limit バイトまでのときだけ読む。
func readBounded(files Files, path string, limit int64) ([]byte, error) {
	info, err := files.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return nil, errUnexpectedFile
	}
	reader, err := files.OpenAt(path, 0)
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	contents, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(contents)) > limit {
		return nil, errUnexpectedFile
	}
	return contents, nil
}
