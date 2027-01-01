package sftp_test

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/sftp"
)

// localSource は、転送元にする手元のファイルを作り、そのパスを返す。権限は、置き換えるファイルのものと違う 0644 にする。
func localSource(t *testing.T, contents string) string {
	t.Helper()
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	source := filepath.Join(home, "settings.env")
	if err := os.WriteFile(source, []byte(contents), 0o644); err != nil {
		t.Fatal(err)
	}
	return filepath.ToSlash(source)
}

func TestOverwritingAServerFileFromTheLocalPaneKeepsItsPermissions(t *testing.T) {
	for _, mode := range []fs.FileMode{0o600, 0o755} {
		t.Run(mode.String(), func(t *testing.T) {
			source := localSource(t, "new")
			remote := remoteWith(map[string]node{"/srv": directory("srv"), "/srv/settings.env": file("settings.env", "old", mode)})
			request := sftp.RemoteTransferRequest{
				SourcePath: source, TargetAlias: "edge", TargetPath: "/srv/settings.env", Operation: sftp.RemotePut, Overwrite: true,
			}
			if err := serviceFor(remote).CopyLocal(t.Context(), request, nil); err != nil {
				t.Fatal(err)
			}
			replaced := remote.nodes["/srv/settings.env"]
			if string(replaced.content) != "new" || replaced.mode.Perm() != mode {
				t.Fatalf("replaced file = %q with mode %o, want %o", replaced.content, replaced.mode.Perm(), mode)
			}
		})
	}
}

func TestOverwritingAServerLinkFromTheLocalPaneDoesNotCopyTheLinksPermissions(t *testing.T) {
	source := localSource(t, "new")
	remote := remoteWith(linkedTree())
	request := sftp.RemoteTransferRequest{
		SourcePath: source, TargetAlias: "edge", TargetPath: "/srv/notes-link", Operation: sftp.RemotePut, Overwrite: true,
	}
	if err := serviceFor(remote).CopyLocal(t.Context(), request, nil); err != nil {
		t.Fatal(err)
	}
	// 代わりのサーバーは、ファイルを 0666 で作る。リンク自身の権限は 0777 である。
	if replaced := remote.nodes["/srv/notes-link"]; replaced.mode != 0o666 {
		t.Fatalf("file that replaced the link has mode %v, want the server default", replaced.mode)
	}
}

func TestResumableOverwriteOfAServerFileKeepsItsPermissions(t *testing.T) {
	source := localSource(t, "new")
	remote := remoteWith(map[string]node{"/settings.env": file("settings.env", "old", 0o600)})
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	createFileRecoveryJob(t, manager, sftp.CreateTransferJob{
		Alias: "edge", SourceAlias: "edge", SourcePath: source, RemotePath: "/settings.env",
		Operation: sftp.RemotePut, TotalBytes: 3, Overwrite: true,
	})
	awaitRecoveryStatus(t, manager, sftp.TransferCompleted)
	replaced := remote.nodes["/settings.env"]
	if string(replaced.content) != "new" || replaced.mode.Perm() != 0o600 {
		t.Fatalf("replaced file = %q with mode %o, want 600", replaced.content, replaced.mode.Perm())
	}
}
