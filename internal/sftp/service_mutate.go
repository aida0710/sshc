package sftp

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
)

// Changes to the remote tree: create, rename, delete, and the
// temporary-file replace that keeps a half-written file from being seen.

// Mkdir は、新しいフォルダを作る。もうある名前は、フォルダでも ErrAlreadyExists で断る。作ったことにすると、
// 名前を入力したユーザーに、前からある中身のあるフォルダを新しいフォルダとして見せてしまう。
func (s Service) Mkdir(ctx context.Context, alias, remotePath string) (Entry, error) {
	cleaned, err := cleanPublicPath(remotePath, false)
	if err != nil {
		return Entry{}, err
	}
	remote, err := s.openRequest(ctx, alias)
	if err != nil {
		return Entry{}, err
	}
	defer remote.Close()
	if mkdirErr := remote.Mkdir(cleaned); mkdirErr != nil {
		// OpenSSH の sftp-server は、もうある名前を理由の無い失敗で断る。名前があるかを見て区別する。
		if _, statErr := remote.Lstat(cleaned); statErr != nil {
			return Entry{}, mkdirErr
		}
		return Entry{}, ErrAlreadyExists
	}
	info, err := remote.Lstat(cleaned)
	if err != nil {
		return Entry{}, err
	}
	return entryAtPath(cleaned, info), nil
}

// CreateEmptyFile creates a new zero-byte regular file without replacing an
// existing remote path. O_EXCL closes the race between an existence check and
// creation on servers that support the standard SFTP open flags.
func (s Service) CreateEmptyFile(ctx context.Context, alias, remotePath string) (Entry, error) {
	cleaned, err := cleanPublicPath(remotePath, false)
	if err != nil {
		return Entry{}, err
	}
	remote, err := s.openRequest(ctx, alias)
	if err != nil {
		return Entry{}, err
	}
	defer remote.Close()
	file, err := remote.OpenFile(cleaned, os.O_WRONLY|os.O_CREATE|os.O_EXCL)
	if err != nil {
		if errors.Is(err, fs.ErrExist) {
			return Entry{}, ErrAlreadyExists
		}
		// OpenSSH の sftp-server は、もうある名前を理由の無い失敗で断る。名前があるかを見て区別する。見るのは断られた
		// あとなので、見てから作るまでのあいだに、ほかの人が作ったファイルを書き換えることは無い。
		if _, statErr := remote.Lstat(cleaned); statErr == nil {
			return Entry{}, ErrAlreadyExists
		}
		return Entry{}, err
	}
	if err := file.Close(); err != nil {
		return Entry{}, err
	}
	info, err := remote.Lstat(cleaned)
	if err != nil {
		return Entry{}, err
	}
	if !info.Mode().IsRegular() {
		return Entry{}, ErrNotRegularFile
	}
	return entryAtPath(cleaned, info), nil
}

// Rename は既存の移動先を上書きしない。置換は Upload と SaveText だけが明示的に扱う。
func (s Service) Rename(ctx context.Context, alias, from, to string) (Entry, error) {
	source, err := cleanPublicPath(from, false)
	if err != nil {
		return Entry{}, err
	}
	target, err := cleanPublicPath(to, false)
	if err != nil {
		return Entry{}, err
	}
	if source == target {
		return Entry{}, ErrAlreadyExists
	}
	remote, err := s.openRequest(ctx, alias)
	if err != nil {
		return Entry{}, err
	}
	defer remote.Close()
	if _, statErr := remote.Lstat(target); statErr == nil {
		return Entry{}, ErrAlreadyExists
	} else if !errors.Is(statErr, fs.ErrNotExist) {
		return Entry{}, statErr
	}
	if err := remote.Rename(source, target); err != nil {
		return Entry{}, err
	}
	info, err := remote.Lstat(target)
	if err != nil {
		return Entry{}, err
	}
	return entryAtPath(target, info), nil
}

func (s Service) replace(
	ctx context.Context,
	remote Remote,
	target string,
	source io.Reader,
	maxBytes int64,
	verify func() error,
) (written int64, resultErr error) {
	temporary, err := s.temporaryPath(target)
	if err != nil {
		return 0, err
	}
	if path.Dir(temporary) != path.Dir(target) || temporary == target {
		return 0, fmt.Errorf("%w: temporary path must be beside the target", ErrInvalidPath)
	}
	file, err := remote.Create(temporary)
	if err != nil {
		return 0, err
	}
	cleanup := true
	defer func() {
		if closeErr := file.Close(); resultErr == nil && closeErr != nil {
			resultErr = closeErr
		}
		if cleanup {
			_ = remote.Remove(temporary)
		}
	}()

	if err := hideUnfinishedFile(temporaryFile{remote: remote, path: temporary}); err != nil {
		return 0, err
	}
	written, err = copyContext(ctx, file, source, maxBytes)
	if err != nil {
		return written, err
	}
	closeErr := file.Close()
	file = closedWriter{}
	if closeErr != nil {
		return written, closeErr
	}
	if err := inheritReplacedAttributes(temporaryFile{remote: remote, path: temporary}, target); err != nil {
		return written, err
	}
	if verify != nil {
		if err := verify(); err != nil {
			return written, err
		}
	}
	if err := remote.Replace(temporary, target); err != nil {
		return written, err
	}
	cleanup = false
	return written, nil
}

func (s Service) temporaryPath(target string) (string, error) {
	if s.TemporaryPath != nil {
		return s.TemporaryPath(target)
	}
	var suffix [12]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		return "", err
	}
	return temporarySiblingPath(target, ".sshc-"+hex.EncodeToString(suffix[:])+".tmp"), nil
}
