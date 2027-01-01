package main

import (
	"crypto/rand"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// sftpSavedFolderMode は、get が作るフォルダのモードである。接続先のモードは写さない。
const sftpSavedFolderMode fs.FileMode = 0o700

// sftpSaveRoot は、get が手元へ書く範囲である。
//
// 転送のあいだ保存先のフォルダを開いたままにし、書く操作をすべてその中で行う。書くたびに絶対パスをたどり直すと、
// 転送のあいだに保存先の中のフォルダが外を指すリンクに替わったとき、保存先の外へ書く。
type sftpSaveRoot struct {
	root *os.Root
	// directory は、root を開いたときの絶対パスである。計画は書く場所を絶対パスで持つので、相対に直すのに使う。
	directory string
}

// openSFTPSaveRoot は、保存先 destination（フォルダかファイル）を含むフォルダを開く。destination が既にあるフォルダなら
// それ自身を、無ければ親を、作ってから開く。
func openSFTPSaveRoot(destination string) (*sftpSaveRoot, error) {
	directory := destination
	if info, err := os.Lstat(destination); err != nil || !info.IsDir() {
		directory = filepath.Dir(destination)
		if err := os.MkdirAll(directory, sftpSavedFolderMode); err != nil {
			return nil, localFileFailure(directory, err)
		}
	}
	root, err := os.OpenRoot(directory)
	if err != nil {
		return nil, localFileFailure(directory, err)
	}
	return &sftpSaveRoot{root: root, directory: directory}, nil
}

func (s *sftpSaveRoot) Close() error { return s.root.Close() }

func (s *sftpSaveRoot) relative(absolute string) (string, error) {
	return filepath.Rel(s.directory, absolute)
}

// makeDirectory は、フォルダ absolute を、無い親も含めて作る。既にあれば何もしない。
func (s *sftpSaveRoot) makeDirectory(absolute string) error {
	name, err := s.relative(absolute)
	if err != nil {
		return localFileFailure(absolute, err)
	}
	return localFileFailure(absolute, s.root.MkdirAll(name, sftpSavedFolderMode))
}

func (s *sftpSaveRoot) exists(absolute string) (bool, error) {
	name, err := s.relative(absolute)
	if err != nil {
		return false, localFileFailure(absolute, err)
	}
	_, err = s.root.Lstat(name)
	if errors.Is(err, fs.ErrNotExist) {
		return false, nil
	}
	return err == nil, localFileFailure(absolute, err)
}

// sftpTemporaryFile は、受け取っている途中の内容を書く、保存先と同じフォルダの一時ファイルである。
type sftpTemporaryFile struct {
	saveRoot *sftpSaveRoot
	file     *os.File
	name     string
	// destination は保存先のパスである。失敗は、ユーザーが知らない一時ファイルではなく、これで述べる。
	destination string
	published   bool
}

// createTemporary は、destination と同じフォルダに一時ファイルを作る。フォルダが無ければ作る。
func (s *sftpSaveRoot) createTemporary(destination string) (*sftpTemporaryFile, error) {
	name, err := s.relative(destination)
	if err != nil {
		return nil, localFileFailure(destination, err)
	}
	directory := filepath.Dir(name)
	if err := s.root.MkdirAll(directory, sftpSavedFolderMode); err != nil {
		return nil, localFileFailure(destination, err)
	}
	temporary := filepath.Join(directory, ".sshc-sftp-"+rand.Text())
	file, err := s.root.OpenFile(temporary, os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return nil, localFileFailure(destination, err)
	}
	return &sftpTemporaryFile{saveRoot: s, file: file, name: temporary, destination: destination}, nil
}

// Write は、受け取った内容を書く。失敗を包むのは、受け取りながら書く io.Copy の失敗が、
// エンジンからの受け取りと手元への書き込みのどちらかを分けるためである。
func (t *sftpTemporaryFile) Write(contents []byte) (int, error) {
	written, err := t.file.Write(contents)
	return written, localFileFailure(t.destination, err)
}

// finish は、書いた内容をディスクに届けてから閉じる。
func (t *sftpTemporaryFile) finish() error {
	if err := t.file.Sync(); err != nil {
		return localFileFailure(t.destination, err)
	}
	return localFileFailure(t.destination, t.file.Close())
}

func (t *sftpTemporaryFile) setModified(modified time.Time) error {
	return localFileFailure(t.destination, t.saveRoot.root.Chtimes(t.name, modified, modified))
}

// publish は、書き終えて閉じた一時ファイルを、保存先の名前にする。
func (t *sftpTemporaryFile) publish() error {
	name, err := t.saveRoot.relative(t.destination)
	if err != nil {
		return localFileFailure(t.destination, err)
	}
	if err := t.saveRoot.root.Rename(t.name, name); err != nil {
		return localFileFailure(t.destination, err)
	}
	t.published = true
	return nil
}

// discard は、publish していない一時ファイルを閉じて消す。
func (t *sftpTemporaryFile) discard() {
	_ = t.file.Close()
	if !t.published {
		_ = t.saveRoot.root.Remove(t.name)
	}
}
