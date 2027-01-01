package application

import (
	"crypto/rand"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"

	"sshc/internal/storage"
)

// writeUnder は、files（root からのパスと中身）を、無いフォルダごと置く。
func writeUnder(t *testing.T, root string, files map[string]string) {
	t.Helper()
	for relative, contents := range files {
		absolute := filepath.Join(root, filepath.FromSlash(relative))
		if err := os.MkdirAll(filepath.Dir(absolute), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(absolute, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
}

func assertUnincludedFiles(t *testing.T, service *Service, want ...string) {
	t.Helper()
	got, err := service.UnincludedFiles()
	if err != nil {
		t.Fatal(err)
	}
	if got == nil || !slices.Equal(got, want) {
		t.Errorf("UnincludedFiles = %#v, want %#v", got, want)
	}
}

func Testどこからも読まれないファイルを作るとIncludeされていないファイルに入りIncludeに足すと外れる(t *testing.T) {
	service, root := newFileOpsService(t)
	assertUnincludedFiles(t, service)

	for _, path := range []string{"lab.conf", "drafts/eu/30-lab.conf"} {
		if _, err := service.Save(newFileRequest(path)); err != nil {
			t.Fatalf("Save(%s) = %v", path, err)
		}
	}
	assertUnincludedFiles(t, service, "drafts/eu/30-lab.conf", "lab.conf")

	entry := readWorkspace(t, root, "config")
	if _, err := service.Save(EditRequest{Kind: EditFileRaw, Path: "config", Base: entry, Raw: "Include drafts/eu/*.conf\n" + entry}); err != nil {
		t.Fatalf("Save(config) = %v", err)
	}
	assertUnincludedFiles(t, service, "lab.conf")
}

func Test名前を変えてIncludeから外れたファイルはIncludeされていないファイルに入る(t *testing.T) {
	service, root := newFileOpsService(t)

	_, err := service.Save(EditRequest{
		Kind: EditFileRename, Path: "conf.d/10-home.conf", Base: readWorkspace(t, root, "conf.d/10-home.conf"),
		DestinationPath: "conf.d/.10-home.conf",
	})
	if err != nil {
		t.Fatalf("Save = %v", err)
	}

	assertUnincludedFiles(t, service, "conf.d/.10-home.conf")
}

// connections/ の残りのファイルは、Connections の［フォルダの確認］にも出る。SSH Config で開けるのは、この一覧からだけである。
func Testどのグループからも読まれないconnectionsのファイルもIncludeされていないファイルに入る(t *testing.T) {
	service, root := newFileOpsService(t)
	writeUnder(t, root, map[string]string{"connections/old/mirage.conf": "Host mirage\n\tHostName 192.0.2.4\n"})

	assertUnincludedFiles(t, service, "connections/old/mirage.conf")
}

func Test設定ファイルでないものはIncludeされていないファイルに入らない(t *testing.T) {
	service, root := newFileOpsService(t)
	writeUnder(t, root, map[string]string{
		"known_hosts":               "",
		"authorized_keys":           "",
		"config.bak":                "Host bastion\n",
		"old.conf~":                 "Host bastion\n",
		"rc":                        "echo hello\n",
		"sshc/leftover.conf":        "Host bastion\n",
		"keys/work/leftover.conf":   "Host bastion\n",
		"hosts.conf":                "192.0.2.4 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPr0nHGmQb99GXmUofxJM4BXGwGzO0jGsQFBspODbkvS fixture\n",
		"folder.conf/not-this-name": "Host bastion\n",
	})
	writePrivateKey(t, filepath.Join(root, "id_ed25519"))
	writePrivateKey(t, filepath.Join(root, "deploy.conf"))

	assertUnincludedFiles(t, service)
}

func Test別の場所を指すリンクはIncludeされていないファイルに入らない(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows でリンクを作るには、特別な権限が要る")
	}
	service, root := newFileOpsService(t)
	outside := t.TempDir()
	writeUnder(t, outside, map[string]string{"pelican.conf": "Host pelican\n"})
	for name, target := range map[string]string{"linked.conf": filepath.Join(outside, "pelican.conf"), "linked": outside} {
		if err := os.Symlink(target, filepath.Join(root, name)); err != nil {
			t.Fatal(err)
		}
	}

	assertUnincludedFiles(t, service)
}

func TestIncludeがシンボリックリンクを通して読むファイルはIncludeされていないファイルに入らない(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows でリンクを作るには、特別な権限が要る")
	}
	service, root := newFileOpsService(t)
	writeUnder(t, root, map[string]string{
		"config":               "Include linked/*.conf\n" + readWorkspace(t, root, "config"),
		"profiles/mirage.conf": "Host mirage\n",
		"profiles/dunlin.conf": "Host dunlin\n",
		"shared/pelican.conf":  "Host pelican\n",
	})
	for name, target := range map[string]string{
		"conf.d/20-mirage.conf": filepath.Join("..", "profiles", "mirage.conf"),
		"linked":                "shared",
	} {
		if err := os.Symlink(target, filepath.Join(root, filepath.FromSlash(name))); err != nil {
			t.Fatal(err)
		}
	}

	assertUnincludedFiles(t, service, "profiles/dunlin.conf")
}

// readRecordingFileSystem は、中身を読んだファイルのパスを残す。
type readRecordingFileSystem struct {
	storage.FileSystem
	reads []string
}

func (fileSystem *readRecordingFileSystem) ReadFile(path string) ([]byte, error) {
	fileSystem.reads = append(fileSystem.reads, path)
	return fileSystem.FileSystem.ReadFile(path)
}

// この一覧は画面を開くたびに作るので、鍵やメモまで読むと、選んでいないファイルの中身を読み続けることになる。
func TestIncludeされていないファイルを探すとき名前が設定ファイルでないものの中身を読まない(t *testing.T) {
	fileSystem := &readRecordingFileSystem{FileSystem: storage.OSFileSystem{}}
	workspace, err := storage.NewWorkspace(fileSystem, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	root := workspace.Root()
	writeUnder(t, root, map[string]string{"config": "Host bastion\n", "draft.conf": "Host dunlin\n", "notes.txt": "memo\n"})
	writePrivateKey(t, filepath.Join(root, "id_ed25519"))
	service := NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader))

	assertUnincludedFiles(t, service, "draft.conf")

	for _, name := range []string{"id_ed25519", "notes.txt"} {
		if slices.Contains(fileSystem.reads, filepath.Join(root, name)) {
			t.Errorf("%s was read", name)
		}
	}
	if !slices.Contains(fileSystem.reads, filepath.Join(root, "draft.conf")) {
		t.Error("the recorder saw no read of draft.conf, so the check above proves nothing")
	}
}
