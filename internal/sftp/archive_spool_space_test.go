package sftp_test

import (
	"context"
	"errors"
	"io/fs"
	"math/rand/v2"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/sftp"
)

// archiveManager は、size バイトのファイルが 1 つ入ったフォルダの ZIP を頼まれた TransferManager と、その spool を返す。
// ファイルの中身は、ZIP にしても縮まない。
func archiveManager(t *testing.T, size int) (manager *sftp.TransferManager, jobID, spoolRoot string) {
	t.Helper()
	incompressible := make([]byte, size)
	_, _ = rand.NewChaCha8([32]byte{}).Read(incompressible)
	remote := remoteWith(map[string]node{
		"/remote":          directory("remote"),
		"/remote/file.bin": file("file.bin", string(incompressible), 0o600),
	})
	spoolRoot = t.TempDir()
	manager = sftp.NewTransferManager(&sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}, spoolRoot)
	t.Cleanup(func() { _ = manager.Close() })
	jobID = "transfer_archivespace"
	if _, err := manager.CreateJob(sftp.CreateTransferJob{ID: jobID, BatchID: "batch_archivespace", Alias: "edge",
		Direction: sftp.TransferDownload, Kind: sftp.TransferFolder, Name: "remote", RemotePath: "/remote", TotalBytes: -1}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(jobID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	return manager, jobID, spoolRoot
}

func TestAnArchiveStopsBeforeItUsesUpTheDiskOfTheSpool(t *testing.T) {
	const size = 1 << 20
	for _, disk := range []struct {
		name  string
		spare uint64
	}{
		{"the disk is already short of space", 0},
		{"the disk becomes short of space while the archive is written", size / 2},
	} {
		t.Run(disk.name, func(t *testing.T) {
			manager, jobID, spoolRoot := archiveManager(t, size)
			manager.SetSpoolFreeSpaceForTest(disk.spare)
			prepared, err := manager.PrepareOwnedArchive(t.Context(), jobID, "edge", "/remote")
			if prepared != nil {
				_ = prepared.Close()
			}
			if !errors.Is(err, sftp.ErrSpoolFull) {
				t.Fatalf("prepare archive = %v, want %v", err, sftp.ErrSpoolFull)
			}
			if left := spooledArchives(t, spoolRoot); len(left) != 0 {
				t.Fatalf("the refused archive left %v", left)
			}
		})
	}
}

func TestAnArchiveThatFitsBesideTheSpaceLeftFreeIsPrepared(t *testing.T) {
	const size, zipOverhead = 1 << 10, 1 << 10
	manager, jobID, _ := archiveManager(t, size)
	manager.SetSpoolFreeSpaceForTest(size + zipOverhead)
	prepared, err := manager.PrepareOwnedArchive(t.Context(), jobID, "edge", "/remote")
	if err != nil {
		t.Fatal(err)
	}
	defer prepared.Close()
	if prepared.Size <= 0 {
		t.Fatalf("prepared %d bytes", prepared.Size)
	}
}

func spooledArchives(t *testing.T, spoolRoot string) []string {
	t.Helper()
	left := []string{}
	if err := filepath.WalkDir(spoolRoot, func(candidate string, entry fs.DirEntry, err error) error {
		if err == nil && strings.HasPrefix(entry.Name(), "archive-") {
			left = append(left, candidate)
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
	return left
}
