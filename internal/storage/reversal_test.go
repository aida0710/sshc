package storage

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// workspaceTree は、ワークスペースのうち sshc の状態のディレクトリを除いた、ファイルの中身とディレクトリの一覧である。
func workspaceTree(t *testing.T, workspace *Workspace) map[string]string {
	t.Helper()
	tree := map[string]string{}
	err := filepath.WalkDir(workspace.Root(), func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if privateStateContains(workspace.StateDir(), path) {
			return filepath.SkipDir
		}
		relative, err := filepath.Rel(workspace.Root(), path)
		if err != nil {
			return err
		}
		if entry.IsDir() {
			tree[relative+"/"] = ""
			return nil
		}
		contents, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		tree[relative] = string(contents)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return tree
}

func TestReversingAChangePutsEveryFileAndFolderBackAsItWas(t *testing.T) {
	manager, workspace := newTestManager(t)
	changed := writeWorkspaceFile(t, workspace, "config", "Host r100\n", 0o600)
	removed := writeWorkspaceFile(t, workspace, "conf.d/pelican.conf", "Host pelican\n", 0o600)
	moveSource := writeWorkspaceFile(t, workspace, "groups/work/mirage.conf", "Host mirage\n", 0o600)
	emptied := filepath.Join(workspace.Root(), "groups", "old")
	if err := os.MkdirAll(emptied, 0o700); err != nil {
		t.Fatal(err)
	}
	before := workspaceTree(t, workspace)

	result, err := manager.Commit(Request{
		Operation:   "config.test",
		Directories: []DirectoryCreate{{Path: filepath.Join(workspace.Root(), "groups", "home")}},
		Changes: []Change{
			{Path: changed, Contents: []byte("Host dunlin\n"), Precondition: Precondition{Exists: true, Digest: Digest([]byte("Host r100\n"))}},
			{Path: filepath.Join(workspace.Root(), "conf.d", "created.conf"), Contents: []byte("Host created\n")},
		},
		Moves:             []Move{{From: moveSource, To: filepath.Join(workspace.Root(), "groups", "home", "mirage.conf"), Precondition: Precondition{Exists: true, Digest: Digest([]byte("Host mirage\n"))}}},
		Removals:          []Removal{{Path: removed, Precondition: Precondition{Exists: true, Digest: Digest([]byte("Host pelican\n"))}, Backup: true}},
		RemoveDirectories: []DirectoryRemoval{{Path: emptied}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if reflect.DeepEqual(workspaceTree(t, workspace), before) {
		t.Fatal("the change wrote nothing")
	}

	reversal, err := manager.Reversal(result.ID)
	if err != nil {
		t.Fatal(err)
	}
	if reversal.Operation != "config.test" {
		t.Errorf("reversal of %q, want config.test", reversal.Operation)
	}
	reversal.Request.Operation = "config.undo"
	if _, err := manager.Commit(reversal.Request); err != nil {
		t.Fatal(err)
	}
	if after := workspaceTree(t, workspace); !reflect.DeepEqual(after, before) {
		t.Fatalf("after reversing = %#v, want %#v", after, before)
	}
}

func TestReversingIsRefusedAndWritesNothingOnceAFileChangedAfterTheChange(t *testing.T) {
	manager, workspace := newTestManager(t)
	config := writeWorkspaceFile(t, workspace, "config", "Host r100\n", 0o600)
	removed := writeWorkspaceFile(t, workspace, "conf.d/pelican.conf", "Host pelican\n", 0o600)
	deleted, err := manager.Commit(Request{
		Operation: "config.test",
		Changes:   []Change{{Path: config, Contents: []byte("Host r100\nHost mirage\n"), Precondition: Precondition{Exists: true, Digest: Digest([]byte("Host r100\n"))}}},
		Removals:  []Removal{{Path: removed, Precondition: Precondition{Exists: true, Digest: Digest([]byte("Host pelican\n"))}, Backup: true}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.Commit(Request{
		Operation: "config.test",
		Changes:   []Change{{Path: config, Contents: []byte("Host dunlin\n"), Precondition: Precondition{Exists: true, Digest: Digest([]byte("Host r100\nHost mirage\n"))}}},
	}); err != nil {
		t.Fatal(err)
	}
	before := workspaceTree(t, workspace)

	reversal, err := manager.Reversal(deleted.ID)
	if err != nil {
		t.Fatal(err)
	}
	reversal.Request.Operation = "config.undo"
	var conflict *ConflictError
	if _, err := manager.Commit(reversal.Request); !errors.As(err, &conflict) {
		t.Fatalf("reversing after a later change = %v, want a conflict", err)
	}
	if after := workspaceTree(t, workspace); !reflect.DeepEqual(after, before) {
		t.Fatalf("a refused reversal wrote %#v, want %#v", after, before)
	}
}

func TestAChangeThatKeptNoBackupCannotBeReversed(t *testing.T) {
	manager, workspace := newTestManager(t)
	removed := writeWorkspaceFile(t, workspace, "id_ed25519", "private key\n", 0o600)
	result, err := manager.Commit(Request{
		Operation: "key.purge",
		Removals:  []Removal{{Path: removed, Precondition: Precondition{Exists: true, Digest: Digest([]byte("private key\n"))}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.Reversal(result.ID); !errors.Is(err, ErrChangeNotReversible) {
		t.Fatalf("reversing a removal without a backup = %v, want ErrChangeNotReversible", err)
	}
}

func TestReversingAChangeThatIsNotInTheHistoryIsRefused(t *testing.T) {
	manager, _ := newTestManager(t)
	if _, err := manager.Reversal("20260805T120000.000-0a1b2c3d"); !errors.Is(err, ErrUnknownTransaction) {
		t.Fatalf("reversing an unknown change = %v, want ErrUnknownTransaction", err)
	}
	if _, err := manager.Reversal("../journal"); !errors.Is(err, ErrUnknownTransaction) {
		t.Fatalf("reversing a malformed name = %v, want ErrUnknownTransaction", err)
	}
}

func TestReversingTakesAwayNestedFoldersTheChangeMadeAndBringsBackNestedFoldersItRemoved(t *testing.T) {
	manager, workspace := newTestManager(t)
	moved := writeWorkspaceFile(t, workspace, "groups/work/eu/lon.conf", "Host lon\n", 0o600)
	before := workspaceTree(t, workspace)

	result, err := manager.Commit(Request{
		Operation:         "config.test",
		Moves:             []Move{{From: moved, To: filepath.Join(workspace.Root(), "archive", "old", "lon.conf"), Precondition: Precondition{Exists: true, Digest: Digest([]byte("Host lon\n"))}}},
		Directories:       []DirectoryCreate{{Path: filepath.Join(workspace.Root(), "archive", "old")}},
		RemoveDirectories: []DirectoryRemoval{{Path: filepath.Join(workspace.Root(), "groups", "work", "eu")}, {Path: filepath.Join(workspace.Root(), "groups", "work")}},
	})
	if err != nil {
		t.Fatal(err)
	}

	reversal, err := manager.Reversal(result.ID)
	if err != nil {
		t.Fatal(err)
	}
	reversal.Request.Operation = "config.undo"
	if _, err := manager.Commit(reversal.Request); err != nil {
		t.Fatalf("reversing = %v", err)
	}
	if after := workspaceTree(t, workspace); !reflect.DeepEqual(after, before) {
		t.Fatalf("after reversing = %#v, want %#v", after, before)
	}
}
