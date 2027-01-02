//go:build unix

package app

import (
	"crypto/rand"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/storage"
)

// 起動時に破棄を終えられなくても、sshcエンジンは起動する。止めると、History からやり直すこともできない。
func TestTheEngineStartsWhenADiscardCannotBeFinished(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root removes a file from a folder without permission")
	}
	home, root := homeWithFiles(t, "10-r100.conf", "20-mirage.conf")
	identifier := leaveHalfDiscardedChange(t, root, "10-r100.conf", "20-mirage.conf")
	backups := filepath.Join(root, "sshc", storage.BackupDirectoryName, identifier)
	if err := os.Chmod(backups, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(backups, 0o700) })

	services, err := newEngineServices(Dependencies{Home: home, Random: rand.Reader})
	if err != nil {
		t.Fatalf("the start = %v, want the engine to start", err)
	}
	if pending, err := services.transactions.Pending(); err != nil || len(pending) != 1 || !pending[0].Discarding {
		t.Fatalf("Pending after the start = %#v, %v; want the discard left for History", pending, err)
	}
	if err := os.Chmod(backups, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := services.config.DiscardPending(identifier); err != nil {
		t.Fatalf("DiscardPending from History = %v", err)
	}
}
