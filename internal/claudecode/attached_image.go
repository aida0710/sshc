package claudecode

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io/fs"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"time"
)

// ErrNoClaudeCode は、ターミナルの前面に、動いている Claude Code が見つからないことを表す。
var ErrNoClaudeCode = errors.New("claudecode: no Claude Code in front of the terminal")

// ErrNotAnImage は、受け取った中身が、Claude Code に渡せる画像でないことを表す。
var ErrNotAnImage = errors.New("claudecode: the contents are not an image Claude Code takes")

// attachedImageLifetime は、Claude Code に渡す画像のファイルを残す長さである。Claude Code は、場所を貼り付けた
// ときに中身を読むので、そのあとは要らない。貼り付けが済んだかは外から分からないので、送るのに掛かる時間より
// ずっと長く残す。
const attachedImageLifetime = time.Hour

// attachedImageExtensions は、渡せる画像の種類と、ファイルの拡張子である。Claude Code は、貼り付けた場所の
// 拡張子で画像かどうかを見分ける。
var attachedImageExtensions = map[string]string{"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}

// attachedImageFolderName は、ユーザーのキャッシュのフォルダの中の、Claude Code に渡す画像を置くフォルダである。
// パスは / で区切る。
const attachedImageFolderName = "sshc/attached-images"

// AttachedImageFolder は、Claude Code に渡す画像を置く、Claude Code と同じマシンのフォルダである。
type AttachedImageFolder struct {
	files     WritableFiles
	directory string
	// err は、フォルダを決められなかった理由である。
	err error
}

// Save は、Claude Code に渡す画像の中身をフォルダのファイルに書き、その場所を返す。場所を Claude Code の入力欄に
// 貼り付けると、Claude Code が画像として読む。
func (folder AttachedImageFolder) Save(contents []byte) (string, error) {
	if folder.err != nil {
		return "", folder.err
	}
	return SaveAttachedImage(folder.files, folder.directory, contents)
}

// SaveAttachedImage は、Claude Code に渡す画像の中身を、files の directory のファイルに書き、その場所を返す。名前は
// ここで決め、種類は中身から見分ける。古いファイルはここで消す。
func SaveAttachedImage(files WritableFiles, directory string, contents []byte) (string, error) {
	extension, ok := attachedImageExtensions[http.DetectContentType(contents)]
	if !ok {
		return "", ErrNotAnImage
	}
	if err := makeDirectories(files, directory); err != nil {
		return "", err
	}
	name := make([]byte, 12)
	if _, err := rand.Read(name); err != nil {
		return "", err
	}
	written := path.Join(directory, hex.EncodeToString(name)+extension)
	if err := writeNewFile(files, written, contents); err != nil {
		return "", err
	}
	// 古さは、いま書いたファイルの時刻から測る。接続先の時計は、sshc エンジンの時計とずれていることがある。
	if info, err := files.Stat(written); err == nil {
		removeAttachedImagesBefore(files, directory, info.ModTime().Add(-attachedImageLifetime))
	}
	return written, nil
}

// makeDirectories は、フォルダ directory を、無い親のフォルダも含めて、ユーザーだけが使える権限で作る。
func makeDirectories(files WritableFiles, directory string) error {
	info, err := files.Stat(directory)
	if err == nil {
		if !info.IsDir() {
			return &fs.PathError{Op: "mkdir", Path: directory, Err: fs.ErrExist}
		}
		return nil
	}
	if parent := path.Dir(directory); parent != directory {
		if err := makeDirectories(files, parent); err != nil {
			return err
		}
	}
	if err := files.MakeDirectory(directory); err != nil {
		// 同時に送った画像が、先にフォルダを作ったかもしれない。
		if info, statErr := files.Stat(directory); statErr == nil && info.IsDir() {
			return nil
		}
		return err
	}
	return nil
}

// writeNewFile は、まだ無いファイル path に contents を書く。
func writeNewFile(files WritableFiles, path string, contents []byte) error {
	writer, err := files.CreateExclusive(path)
	if err != nil {
		return err
	}
	if _, err := writer.Write(contents); err != nil {
		_ = writer.Close()
		_ = files.Remove(path)
		return err
	}
	if err := writer.Close(); err != nil {
		_ = files.Remove(path)
		return err
	}
	return nil
}

// removeAttachedImagesBefore は、directory のファイルのうち、before より前に書いたものを消す。消せなくても、
// 次に送るときにまた試すので、失敗は伝えない。
func removeAttachedImagesBefore(files WritableFiles, directory string, before time.Time) {
	listed, err := files.ReadDir(directory)
	if err != nil {
		return
	}
	for _, info := range listed {
		if info.Mode().IsRegular() && info.ModTime().Before(before) {
			_ = files.Remove(path.Join(directory, info.Name()))
		}
	}
}

// localAttachedImageFolder は、sshc エンジンのマシンの、Claude Code に渡す画像を置くフォルダである。同期するフォルダ
// （~/.ssh/sshc）ではなく、ユーザーのキャッシュのフォルダに置く。パスは、ほかと同じく / で区切る（Windows の
// ファイルの関数も / を受け付ける）。
func localAttachedImageFolder() AttachedImageFolder {
	cache, err := os.UserCacheDir()
	if err != nil {
		return AttachedImageFolder{err: err}
	}
	return AttachedImageFolder{files: LocalFiles{}, directory: path.Join(filepath.ToSlash(cache), attachedImageFolderName)}
}
