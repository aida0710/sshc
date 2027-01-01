//go:build !windows

package sftp_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/sftp"
)

// executableLocalFile は、上書きの対象にする、実行できる手元のファイルを作り、そのパスを返す。
func executableLocalFile(t *testing.T) string {
	t.Helper()
	target := filepath.Join(t.TempDir(), "deploy.sh")
	if err := os.WriteFile(target, []byte("old"), 0o755); err != nil {
		t.Fatal(err)
	}
	// WriteFile の権限からは umask の分が引かれるので、付け直して決まった値にする。
	if err := os.Chmod(target, 0o755); err != nil {
		t.Fatal(err)
	}
	return target
}

func requireOverwrittenExecutable(t *testing.T, target string) {
	t.Helper()
	contents, err := os.ReadFile(target)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(target)
	if err != nil {
		t.Fatal(err)
	}
	if string(contents) != "new" || info.Mode().Perm() != 0o755 {
		t.Fatalf("replaced file = %q with mode %o, want 755", contents, info.Mode().Perm())
	}
}

func TestOverwritingALocalFileFromAServerKeepsItsPermissions(t *testing.T) {
	target := executableLocalFile(t)
	remote := remoteWith(map[string]node{"/deploy.sh": file("deploy.sh", "new", 0o644)})
	request := sftp.RemoteTransferRequest{
		SourceAlias: "edge", SourcePath: "/deploy.sh", TargetPath: target, Operation: sftp.RemoteGet, Overwrite: true,
	}
	if err := serviceFor(remote).CopyLocal(t.Context(), request, nil); err != nil {
		t.Fatal(err)
	}
	requireOverwrittenExecutable(t, target)
}

func TestResumableOverwriteOfALocalFileKeepsItsPermissions(t *testing.T) {
	target := executableLocalFile(t)
	remote := remoteWith(map[string]node{"/deploy.sh": file("deploy.sh", "new", 0o644)})
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	createFileRecoveryJob(t, manager, sftp.CreateTransferJob{
		Alias: "edge", SourceAlias: "edge", SourcePath: "/deploy.sh", RemotePath: target,
		Operation: sftp.RemoteGet, TotalBytes: 3, Overwrite: true,
	})
	awaitRecoveryStatus(t, manager, sftp.TransferCompleted)
	requireOverwrittenExecutable(t, target)
}
