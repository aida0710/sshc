package sftp

import (
	"os"
	"path/filepath"
	"testing"
)

func TestOpenSSHTemporaryFilePermissionsChangeThroughItsHandleNotItsPath(t *testing.T) {
	client := openOpenSSHTestClient(t)
	directory := newOpenSSHFixtureDirectory(t)
	temporary := filepath.Join(directory, "temporary")
	output, err := client.Create(filepath.ToSlash(temporary))
	if err != nil {
		t.Fatal(err)
	}
	defer output.Close()
	// 同じパスに別のファイルを置く。パスで変えると、こちらの権限が変わる。
	opened := filepath.Join(directory, "opened")
	if err := os.Rename(temporary, opened); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(temporary, []byte("other"), 0o600); err != nil {
		t.Fatal(err)
	}
	unfinished := temporaryFile{remote: client, path: filepath.ToSlash(temporary), writer: output}
	if err := unfinished.setPermissions(0o640); err != nil {
		t.Fatal(err)
	}
	for filePath, permissions := range map[string]os.FileMode{opened: 0o640, temporary: 0o600} {
		info, err := os.Stat(filePath)
		if err != nil {
			t.Fatal(err)
		}
		if info.Mode().Perm() != permissions {
			t.Fatalf("permissions for %s = %o, want %o", filepath.Base(filePath), info.Mode().Perm(), permissions)
		}
	}
}
