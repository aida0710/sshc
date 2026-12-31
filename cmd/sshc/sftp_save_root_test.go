package main

import (
	"os"
	"path/filepath"
	"testing"
)

func openTestSaveRoot(t *testing.T, destination string) *sftpSaveRoot {
	t.Helper()
	saveRoot, err := openSFTPSaveRoot(destination)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = saveRoot.Close() })
	return saveRoot
}

// 保存しているあいだに、保存先の中のフォルダが外を指すリンクに替わっても、外へは書かない。
func TestSavingNeverWritesOutsideTheChosenDestination(t *testing.T) {
	home := t.TempDir()
	outside, destination := filepath.Join(home, "outside"), filepath.Join(home, "shared", "site")
	if err := os.Mkdir(outside, 0o700); err != nil {
		t.Fatal(err)
	}
	for name, linkTarget := range map[string]string{
		"相対のリンク": filepath.Join("..", "..", "outside"),
		"絶対のリンク": outside,
	} {
		t.Run(name, func(t *testing.T) {
			saveRoot := openTestSaveRoot(t, destination)
			assets := filepath.Join(destination, "assets")
			if err := saveRoot.makeDirectory(assets); err != nil {
				t.Fatal(err)
			}
			if err := os.Remove(assets); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(linkTarget, assets); err != nil {
				t.Skipf("symlinks are unavailable: %v", err)
			}
			t.Cleanup(func() { _ = os.Remove(assets) })

			if temporary, err := saveRoot.createTemporary(filepath.Join(assets, "logo.svg")); err == nil {
				_ = temporary.file.Close()
				t.Error("保存先の外に、一時ファイルを作れた")
			}
			entries, err := os.ReadDir(outside)
			if err != nil || len(entries) != 0 {
				t.Errorf("保存先の外に書かれた: %v, %v", entries, err)
			}
		})
	}
}

// 保存先のフォルダが無ければ作り、既にあるフォルダの中へも、カレントフォルダの中へも保存できる。
func TestSavingIntoANewOrAnExistingFolder(t *testing.T) {
	home := t.TempDir()
	existing := filepath.Join(home, "existing")
	if err := os.Mkdir(existing, 0o700); err != nil {
		t.Fatal(err)
	}
	for name, test := range map[string]struct{ destination, file string }{
		"まだ無いフォルダの下のファイル": {filepath.Join(home, "new", "deep", "a.txt"), filepath.Join(home, "new", "deep", "a.txt")},
		"既にあるフォルダの中":      {existing, filepath.Join(existing, "nested", "a.txt")},
		"まだ無いフォルダの中":      {filepath.Join(home, "tree"), filepath.Join(home, "tree", "nested", "a.txt")},
	} {
		t.Run(name, func(t *testing.T) {
			saveRoot := openTestSaveRoot(t, test.destination)
			if err := saveRoot.makeDirectory(filepath.Dir(test.file)); err != nil {
				t.Fatal(err)
			}
			temporary, err := saveRoot.createTemporary(test.file)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := temporary.file.WriteString("saved"); err != nil {
				t.Fatal(err)
			}
			if err := temporary.file.Close(); err != nil {
				t.Fatal(err)
			}
			if err := temporary.publish(test.file); err != nil {
				t.Fatal(err)
			}
			contents, err := os.ReadFile(test.file)
			if err != nil || string(contents) != "saved" {
				t.Errorf("保存した中身 = %q, %v", contents, err)
			}
		})
	}
}
