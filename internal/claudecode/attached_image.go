package claudecode

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

// ErrNotAnImage は、受け取った中身が、Claude Code に渡せる画像でないことを表す。
var ErrNotAnImage = errors.New("claudecode: the contents are not an image Claude Code takes")

// attachedImageLifetime は、チャットから送る画像のファイルを残す長さである。Claude Code は、場所を貼り付けた
// ときに中身を読むので、そのあとは要らない。貼り付けが済んだかは外から分からないので、送るのに掛かる時間より
// ずっと長く残す。
const attachedImageLifetime = time.Hour

// attachedImageExtensions は、渡せる画像の種類と、ファイルの拡張子である。Claude Code は、貼り付けた場所の
// 拡張子で画像かどうかを見分ける。
var attachedImageExtensions = map[string]string{"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}

// SaveAttachedImage は、チャットから送る画像の中身を directory のファイルに書き、その場所を返す。場所を Claude Code の
// 入力欄に貼り付けると、Claude Code が画像として読む。名前はここで決め、種類は中身から見分ける。古いファイルは
// ここで消す。
func SaveAttachedImage(directory string, contents []byte) (string, error) {
	extension, ok := attachedImageExtensions[http.DetectContentType(contents)]
	if !ok {
		return "", ErrNotAnImage
	}
	if err := os.MkdirAll(directory, 0o700); err != nil {
		return "", err
	}
	removeExpiredAttachedImages(directory, time.Now().Add(-attachedImageLifetime))
	name := make([]byte, 12)
	if _, err := rand.Read(name); err != nil {
		return "", err
	}
	path := filepath.Join(directory, hex.EncodeToString(name)+extension)
	if err := os.WriteFile(path, contents, 0o600); err != nil {
		return "", err
	}
	return path, nil
}

// removeExpiredAttachedImages は、directory のファイルのうち、before より前に書いたものを消す。消せなくても、
// 次に送るときにまた試すので、失敗は伝えない。
func removeExpiredAttachedImages(directory string, before time.Time) {
	files, err := os.ReadDir(directory)
	if err != nil {
		return
	}
	for _, file := range files {
		info, err := file.Info()
		if err != nil || !info.Mode().IsRegular() || !info.ModTime().Before(before) {
			continue
		}
		_ = os.Remove(filepath.Join(directory, file.Name()))
	}
}

// AttachedImageDirectory は、チャットから送る画像を置く、このユーザーのフォルダを返す。同期するフォルダ
// （~/.ssh/sshc）には置かない。
func AttachedImageDirectory() (string, error) {
	cache, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(cache, "sshc", "attached-images"), nil
}
