package storage

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

const (
	// MaxFileSize は、設定ファイルひとつをメモリへ読み込む量の上限。実際の
	// クライアント設定はこれよりはるかに小さい。
	MaxFileSize = 1 << 20

	// DirectoryPermission は、このアプリケーションが作るディレクトリに適用される。
	DirectoryPermission fs.FileMode = 0o700
	// FilePermission は、管理対象ファイルが持ちうる最大の権限。既存のより厳しい権限は
	// そのまま保たれる。
	FilePermission fs.FileMode = 0o600
)

var (
	ErrFileTooLarge   = errors.New("file is larger than the supported maximum")
	ErrNotRegularFile = errors.New("path is not a regular file")
	// ErrBadOwnerOrPermissions は、持ち主がこのユーザーでも root でもないか、グループかほかの
	// ユーザーが書けるファイルを表す。OpenSSH が同じファイルを断るときの言葉に合わせ、直し方を添える。
	ErrBadOwnerOrPermissions = errors.New("bad owner or permissions; it must be owned by you or root and writable only by its owner (chmod go-w)")
)

// FileSystem は、このパッケージがディスクに触れる唯一の通り道。テストは
// OSFileSystem を包み、任意の段階で失敗を注入する。
type FileSystem interface {
	// ReadFile は、シンボリックリンクをたどらずに通常ファイルを読む。
	ReadFile(path string) ([]byte, error)
	// ReadOwnedFile は ReadFile と同じく読む。ただし macOS と Linux では、開いたファイルの持ち主が
	// このユーザーか root でないか、グループかほかのユーザーが書けるなら ErrBadOwnerOrPermissions を
	// 返す。OpenSSH が ~/.ssh/config と Include で読むファイルに求める条件である。
	ReadOwnedFile(path string) ([]byte, error)
	Lstat(path string) (fs.FileInfo, error)
	ReadDir(path string) ([]fs.DirEntry, error)
	// Glob は辞書順で一致を返す。
	Glob(pattern string) ([]string, error)
	MkdirAll(path string, permission fs.FileMode) error
	// WriteTemp は directory に新しいファイルを作り、contents を書き、permission を
	// 適用し、ディスクへフラッシュして、そのパスを返す。
	WriteTemp(directory, prefix string, permission fs.FileMode, contents []byte) (string, error)
	// StageFileは、request.Sourceを読みながらrequest.Directoryの非公開の一時ファイルへ
	// 書き、ディスクへフラッシュする。中身をメモリに持たない。公開する名前は、返した
	// StagedFileのPublishで決める。
	//
	// ほかの任意実装（WriteAtomicなど）と違い、必須のメソッドにしてある。任意実装に
	// すると、実装しないFileSystemのために中身をメモリへ読む代わりの処理が要り、
	// FileSystemを包む側が転送を忘れたとき、黙ってその処理へ落ちる。
	StageFile(request StageRequest) (*StagedFile, error)
	Rename(oldPath, newPath string) error
	// MovePrivate はオブジェクトの同一性と非公開状態のセキュリティ規則を維持したまま、
	// 既存の機密ファイルを移動する。
	MovePrivate(oldPath, newPath string) error
	Remove(path string) error
	SyncDir(path string) error
	EvalSymlinks(path string) (string, error)
}

// OSFileSystem は FileSystem のネイティブ OS 実装。
type OSFileSystem struct{}

// executableBitReporter は任意実装とする。実装しない FileSystem は OS の実装を包んで
// いるものとみなし、nativeReportsExecutableBit に従う。
type executableBitReporter interface {
	ReportsExecutableBit() bool
}

// ReportsExecutableBit は、Lstat が最後に書いた owner の実行ビットを返すかを言う。
// Windows の Lstat は読み取り専用属性から 0666 か 0444 を作るだけなので、0700 で
// 書いたファイルも 0600 と読める。同期と復旧は、この違いを変更と読んではならない。
func ReportsExecutableBit(fileSystem FileSystem) bool {
	if reporter, ok := fileSystem.(executableBitReporter); ok {
		return reporter.ReportsExecutableBit()
	}
	return nativeReportsExecutableBit
}

func (OSFileSystem) ReportsExecutableBit() bool { return nativeReportsExecutableBit }

// observableOwnerMode は、owner の権限のうちこの FileSystem が読み返せる部分だけを
// 残す。実行ビットを持たない FileSystem で残るのは書き込みビットだけで、これは
// Windows の読み取り専用属性に対応する。
func observableOwnerMode(fileSystem FileSystem, mode fs.FileMode) fs.FileMode {
	if ReportsExecutableBit(fileSystem) {
		return mode.Perm() & 0o700
	}
	return mode.Perm() & 0o200
}

// atomicFileWriter は、一時ファイルの作成から rename と親 directory の同期まで、
// 同じ検証済み directory handle に固定できるネイティブ実装である。FileSystem の
// fault-injection fake は従来どおり各段階を包めるよう、任意 interface にしておく。
type atomicFileWriter interface {
	WriteAtomic(path, prefix string, permission fs.FileMode, contents []byte) error
}

func (OSFileSystem) WriteAtomic(path, prefix string, permission fs.FileMode, contents []byte) error {
	return writeAtomicFileNative(path, prefix, permission, contents)
}

func writeAtomicFileNative(path, prefix string, permission fs.FileMode, contents []byte) error {
	return writeAtomicFileNativeWith(path, prefix, permission, contents, nil)
}

// writeAtomicFileNativeWithは、contentsをpathと同じディレクトリの一時ファイルへ書き、
// 1回のrenameでpathへ置く。手順はStageFileと同じstageFileNativeを使う。原子的な置き換えの
// 決まり（非公開の一時ファイル、開いたディレクトリへの固定、fsync）を、OSごとに1か所に
// 保つためである。afterParentOpenはテストの差し込み口である（stageFileNativeを参照）。
func writeAtomicFileNativeWith(path, prefix string, permission fs.FileMode, contents []byte, afterParentOpen func()) error {
	target, err := cleanAtomicTarget(path)
	if err != nil {
		return err
	}
	staged, err := stageFileNative(StageRequest{
		Directory:  filepath.Dir(target),
		Prefix:     prefix,
		Permission: permission,
		Source:     bytes.NewReader(contents),
		Maximum:    int64(len(contents)),
	}, afterParentOpen)
	if err != nil {
		return err
	}
	defer staged.Discard()
	return staged.Publish(target)
}

func (OSFileSystem) ReadFile(path string) ([]byte, error) {
	return ReadFileLimited(OSFileSystem{}, path, MaxFileSize)
}

func (OSFileSystem) ReadOwnedFile(path string) ([]byte, error) {
	file, err := openRegularNoFollow(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	// パスではなく開いたファイルで確かめる。確かめてから開くまでの間に差し替えられても、読む中身は
	// 確かめたファイルのものである。
	if err := verifyOwnedFile(file); err != nil {
		return nil, &fs.PathError{Op: "open", Path: path, Err: err}
	}
	return readBoundedRegularFile(file, MaxFileSize)
}

// ReadFileLimited reads a regular file without following a symbolic link and
// applies a caller-specific limit. Large binary assets use this without
// weakening the much smaller limit for ordinary configuration documents.
func ReadFileLimited(fileSystem FileSystem, path string, maximum int64) ([]byte, error) {
	if maximum < 0 {
		return nil, ErrFileTooLarge
	}
	if reader, ok := fileSystem.(interface {
		ReadFileLimited(string, int64) ([]byte, error)
	}); ok {
		return reader.ReadFileLimited(path, maximum)
	}
	contents, err := fileSystem.ReadFile(path)
	if err != nil {
		return nil, err
	}
	if int64(len(contents)) > maximum {
		return nil, ErrFileTooLarge
	}
	return contents, nil
}

func (OSFileSystem) ReadFileLimited(path string, maximum int64) ([]byte, error) {
	if maximum < 0 {
		return nil, ErrFileTooLarge
	}
	file, err := openRegularNoFollow(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return readBoundedRegularFile(file, maximum)
}

// ReadFilePrefix reads at most maximum leading bytes from a regular file.
// Listing large binary assets needs only a magic header and must not allocate
// the full file merely to identify its media type.
func ReadFilePrefix(fileSystem FileSystem, path string, maximum int) ([]byte, error) {
	if maximum < 0 {
		return nil, os.ErrInvalid
	}
	if reader, ok := fileSystem.(interface {
		ReadFilePrefix(string, int) ([]byte, error)
	}); ok {
		return reader.ReadFilePrefix(path, maximum)
	}
	contents, err := fileSystem.ReadFile(path)
	if err != nil {
		return nil, err
	}
	return contents[:min(len(contents), maximum)], nil
}

func (OSFileSystem) ReadFilePrefix(path string, maximum int) ([]byte, error) {
	file, err := openRegularNoFollow(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return readRegularFilePrefix(file, maximum)
}

func readRegularFilePrefix(file *os.File, maximum int) ([]byte, error) {
	if maximum < 0 {
		return nil, os.ErrInvalid
	}
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, ErrNotRegularFile
	}
	return io.ReadAll(io.LimitReader(file, int64(maximum)))
}

func readBoundedRegularFile(file *os.File, maximum int64) ([]byte, error) {
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, ErrNotRegularFile
	}
	contents, err := io.ReadAll(io.LimitReader(file, maximum+1))
	if err != nil {
		return nil, err
	}
	if int64(len(contents)) > maximum {
		return nil, ErrFileTooLarge
	}
	return contents, nil
}

func (OSFileSystem) Lstat(path string) (fs.FileInfo, error) { return os.Lstat(path) }

func (OSFileSystem) ReadDir(path string) ([]fs.DirEntry, error) { return os.ReadDir(path) }

func (OSFileSystem) Glob(pattern string) ([]string, error) { return filepath.Glob(pattern) }

func (OSFileSystem) MkdirAll(path string, permission fs.FileMode) error {
	return makePrivateDirectories(path, permission)
}

func (OSFileSystem) WriteTemp(directory, prefix string, permission fs.FileMode, contents []byte) (string, error) {
	return writeTemp(directory, prefix, permission, contents, createPrivateTemp)
}

func (OSFileSystem) StageFile(request StageRequest) (*StagedFile, error) {
	if request.Maximum < 0 {
		return nil, ErrFileTooLarge
	}
	directory, err := cleanStageDirectory(request.Directory)
	if err != nil {
		return nil, err
	}
	request.Directory = directory
	return stageFileNative(request, nil)
}

type privateTempCreator func(directory, prefix string) (*os.File, error)

func writeTemp(directory, prefix string, permission fs.FileMode, contents []byte, create privateTempCreator) (string, error) {
	file, err := create(directory, prefix)
	if err != nil {
		if file != nil {
			path := file.Name()
			_ = file.Close()
			_ = removeNoFollow(path)
		}
		return "", err
	}
	if file == nil {
		return "", os.ErrInvalid
	}
	path := file.Name()
	if err := writeAndFlush(file, permission, contents); err != nil {
		_ = file.Close()
		_ = removeNoFollow(path)
		return "", err
	}
	if err := file.Close(); err != nil {
		_ = removeNoFollow(path)
		return "", err
	}
	return path, nil
}

func writeAndFlush(file *os.File, permission fs.FileMode, contents []byte) error {
	if err := file.Chmod(permission); err != nil {
		return err
	}
	if _, err := file.Write(contents); err != nil {
		return err
	}
	return file.Sync()
}

func (OSFileSystem) Rename(oldPath, newPath string) error { return replaceFile(oldPath, newPath) }

func (OSFileSystem) MovePrivate(oldPath, newPath string) error {
	return movePrivateFile(oldPath, newPath)
}

func (OSFileSystem) Remove(path string) error { return removeNoFollow(path) }

func (OSFileSystem) SyncDir(path string) error { return syncDirectory(path) }

func (OSFileSystem) EvalSymlinks(path string) (string, error) { return filepath.EvalSymlinks(path) }

// WriteAtomicFile は同じディレクトリの非公開一時ファイルへ書き、1回のrenameで公開する。
// 失敗したときは一時ファイルを除去し、公開後は親ディレクトリを同期する。
func WriteAtomicFile(fileSystem FileSystem, path, prefix string, permission fs.FileMode, contents []byte) error {
	if writer, ok := fileSystem.(atomicFileWriter); ok {
		return writer.WriteAtomic(path, prefix, permission, contents)
	}
	return writeAtomicFileFallback(fileSystem, path, prefix, permission, contents)
}

func writeAtomicFileFallback(fileSystem FileSystem, path, prefix string, permission fs.FileMode, contents []byte) error {
	directory := filepath.Dir(path)
	temporary, err := fileSystem.WriteTemp(directory, prefix, permission, contents)
	if err != nil {
		return err
	}
	defer func() { _ = fileSystem.Remove(temporary) }()
	if err := fileSystem.Rename(temporary, path); err != nil {
		return err
	}
	return fileSystem.SyncDir(directory)
}
