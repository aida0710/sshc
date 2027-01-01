package secret_test

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sshc/internal/secret"
	"sshc/internal/storage"
)

const (
	originalFinderMetadata = "view settings of ~/.ssh"
	foreignContents        = "left by another program"
)

// finderMetadataBackup は、~/.ssh にある .DS_Store を書き換えて、書き換える前の中身を世代バックアップに控えた状態。
type finderMetadataBackup struct {
	service *secret.Service
	manager *storage.Manager
	// backups は世代バックアップの場所、path はその中の .DS_Store の控えの場所。
	backups string
	path    string
}

func backUpFinderMetadata(t *testing.T, fileSystem storage.FileSystem) finderMetadataBackup {
	t.Helper()
	workspace, err := storage.NewWorkspace(fileSystem, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := workspace.EnsureDirectory(workspace.Root()); err != nil {
		t.Fatal(err)
	}
	service, manager := newSealedService(workspace, time.Now)
	if err := service.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	metadata := filepath.Join(workspace.Root(), ".DS_Store")
	if err := os.WriteFile(metadata, []byte(originalFinderMetadata), 0o600); err != nil {
		t.Fatal(err)
	}
	change, err := manager.Commit(storage.Request{Operation: "test.replace", Changes: []storage.Change{{
		Path: metadata, Contents: []byte("replaced"),
		Precondition: storage.Precondition{Exists: true, Digest: storage.Digest([]byte(originalFinderMetadata))},
	}}})
	if err != nil {
		t.Fatal(err)
	}
	backups := filepath.Join(workspace.StateDir(), storage.BackupDirectoryName)
	return finderMetadataBackup{
		service: service,
		manager: manager,
		backups: backups,
		path:    filepath.Join(backups, change.ID, ".DS_Store"),
	}
}

// writeForeignFile は、ほかのプログラムが作ったファイルを置く。acltest.WritePrivateFile は使わない。Windows で
// ほかのプログラムが作るファイルの DACL は、親から継承したもので保護されておらず、sshc の読み方では断られる。
func writeForeignFile(t *testing.T, path string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(foreignContents), 0o600); err != nil {
		t.Fatal(err)
	}
}

// Finder やエクスプローラーが backups に作ったファイルは、バックアップではない。暗号化し直そうとすると、以後の変更が
// 毎回失敗する。~/.ssh にある同じ名前のファイルを sshc が控えたものは、バックアップなので新しい鍵へ移す。
func TestChangeMasterPasswordSkipsFilesOtherProgramsLeftAmongTheBackups(t *testing.T) {
	backup := backUpFinderMetadata(t, storage.OSFileSystem{})
	leftovers := []string{
		filepath.Join(backup.backups, ".DS_Store"),
		filepath.Join(backup.backups, "notes", "memo.txt"),
		filepath.Join(filepath.Dir(backup.path), "Desktop.ini"),
	}
	for _, leftover := range leftovers {
		writeForeignFile(t, leftover)
	}

	if err := backup.service.ChangeMasterPassword(context.Background(), passphrase, "a new master password"); err != nil {
		t.Fatalf("ChangeMasterPassword with files of other programs among the backups = %v", err)
	}

	for _, leftover := range leftovers {
		if body, err := os.ReadFile(leftover); err != nil || string(body) != foreignContents {
			t.Errorf("%s = %q, %v; want it untouched", leftover, body, err)
		}
	}
	if body, err := backup.manager.ReadBackup(backup.path); err != nil || string(body) != originalFinderMetadata {
		t.Errorf("the backup of ~/.ssh/.DS_Store = %q, %v; want it readable with the new master password", body, err)
	}
}

// explorerFileRefusingFileSystem は、sshc のフォルダの下にある desktop.ini を読ませない。Windows の OSFileSystem は、
// エクスプローラーが作ったファイルを、DACL が保護されていないので断る。それをほかの OS でも再現する。
// FileSystem を interface として埋め込むので、OSFileSystem の ReadPrivateFile は昇格しない。
type explorerFileRefusingFileSystem struct {
	storage.FileSystem
}

func (fileSystem explorerFileRefusingFileSystem) ReadPrivateFile(path string) ([]byte, error) {
	if strings.EqualFold(filepath.Base(path), "desktop.ini") {
		return nil, errors.New("the DACL of a file made by Explorer is not protected")
	}
	return fileSystem.ReadFile(path)
}

func TestChangeMasterPasswordSkipsAnExplorerFileThatCannotBeReadAsPrivateState(t *testing.T) {
	backup := backUpFinderMetadata(t, explorerFileRefusingFileSystem{FileSystem: storage.OSFileSystem{}})
	writeForeignFile(t, filepath.Join(filepath.Dir(backup.path), "desktop.ini"))

	if err := backup.service.ChangeMasterPassword(context.Background(), passphrase, "a new master password"); err != nil {
		t.Fatalf("ChangeMasterPassword with a file made by Explorer among the backups = %v", err)
	}
}
