package httpserver

import (
	"io/fs"
	"testing"

	sshcSFTP "sshc/internal/sftp"
)

func TestAListedFolderWithSetgidReadsAsLsShowsIt(t *testing.T) {
	described := describeSFTPEntry(sshcSFTP.Entry{Name: "shared", Type: sshcSFTP.EntryDirectory, Mode: fs.ModeDir | fs.ModeSetgid | 0o755})
	if described.Mode != "drwxr-sr-x" {
		t.Fatalf("mode = %q, want drwxr-sr-x as ls shows it", described.Mode)
	}
}
