package application

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sshc/internal/sessionlog"
	"sshc/internal/storage"
)

func TestSessionLogsAreRefusedInsideTheSSHDirectoryEvenWhenItIsASymlink(t *testing.T) {
	home := t.TempDir()
	linkedSSH := filepath.Join(home, "dotfiles", "ssh")
	if err := os.MkdirAll(linkedSSH, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(linkedSSH, filepath.Join(home, ".ssh")); err != nil {
		t.Skipf("this platform cannot create the symlink: %v", err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	service := NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader))
	if err := service.PrepareMachine(rand.Reader, testMachineStart); err != nil {
		t.Fatal(err)
	}
	base := service.ThisMachineSettings()
	next := base
	next.SessionLogDirectory = "~/.ssh/logs"
	if _, err := service.SetMachineSettings(service.MachineID(), base, next); err != nil {
		t.Fatal(err)
	}

	if directory, err := service.SessionLogDirectory(); !errors.Is(err, sessionlog.ErrSynchronizedDirectory) {
		t.Fatalf("SessionLogDirectory = %q, %v; want ErrSynchronizedDirectory", directory, err)
	}
}
