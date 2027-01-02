package sftp

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestOpenSSHBatchPermissionsChangeFilesAndDirectoriesWithoutChangingALinkTarget(t *testing.T) {
	client := openOpenSSHTestClient(t)
	directory := newOpenSSHFixtureDirectory(t)
	group := filepath.Join(directory, "group")
	if err := os.Mkdir(group, 0o700); err != nil {
		t.Fatal(err)
	}
	inside := filepath.Join(group, "inside.txt")
	outside := filepath.Join(directory, "outside.txt")
	standalone := filepath.Join(directory, "standalone.txt")
	for _, filePath := range []string{inside, outside, standalone} {
		if err := os.WriteFile(filePath, []byte("fixture"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.Symlink(outside, filepath.Join(group, "link")); err != nil {
		t.Fatal(err)
	}
	selection := []ChmodEntry{}
	for _, candidate := range []string{group, standalone} {
		remotePath := filepath.ToSlash(candidate)
		info, err := client.Lstat(remotePath)
		if err != nil {
			t.Fatal(err)
		}
		selection = append(selection, ChmodEntry{Path: remotePath, ExpectedRevision: metadataRevision(info)})
	}
	service := Service{Open: func(_ context.Context, _ string) (Remote, error) { return client, nil }}
	plan, err := service.PrepareChmod(t.Context(), ChmodRequest{Alias: "fixture", Entries: selection,
		Options: ChmodOptions{FileMode: 0o640, DirectoryMode: 0o750, Recursive: true},
	})
	if err != nil {
		t.Fatal(err)
	}
	defer plan.Close()
	if plan.Files != 2 || plan.Directories != 1 || plan.SkippedSymlinks != 1 {
		t.Fatalf("plan = %+v", plan)
	}
	changed, err := plan.Apply(t.Context(), plan.Revision)
	if err != nil || changed.Applied != 3 {
		t.Fatalf("permission changes = %+v, %v", changed, err)
	}
	for filePath, permissions := range map[string]os.FileMode{inside: 0o640, standalone: 0o640, group: 0o750, outside: 0o600} {
		info, err := os.Stat(filePath)
		if err != nil || info.Mode().Perm() != permissions {
			t.Fatalf("permissions for %s = %v; expected %o, error %v", filePath, info, permissions, err)
		}
	}
}

func TestOpenSSHPermissionChangesThroughAFolderLinkAreRefusedBecauseOfTheLink(t *testing.T) {
	client := openOpenSSHTestClient(t)
	directory := newOpenSSHFixtureDirectory(t)
	release := filepath.Join(directory, "release")
	if err := os.Mkdir(release, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(release, "notes.txt"), []byte("fixture"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink("release", filepath.Join(directory, "current")); err != nil {
		t.Fatal(err)
	}
	throughLink := filepath.ToSlash(filepath.Join(directory, "current", "notes.txt"))
	info, err := client.Lstat(throughLink)
	if err != nil {
		t.Fatal(err)
	}
	service := Service{Open: func(_ context.Context, _ string) (Remote, error) { return client, nil }}
	_, err = service.PrepareChmod(t.Context(), ChmodRequest{Alias: "fixture",
		Entries: []ChmodEntry{{Path: throughLink, ExpectedRevision: metadataRevision(info)}}, Options: ChmodOptions{FileMode: 0o640, DirectoryMode: 0o750},
	})
	if !errors.Is(err, ErrPathThroughLink) {
		t.Fatalf("plan through the link = %v, want %v", err, ErrPathThroughLink)
	}
	if mode := modeOf(t, filepath.Join(release, "notes.txt")); mode.Perm() != 0o600 {
		t.Fatalf("a refused change left mode %v", mode)
	}
}

// chmodThroughPlan は、画面と同じく計画を立ててから、同じ権限をファイルとフォルダに適用する。
func chmodThroughPlan(t *testing.T, filePath string, options ChmodOptions) {
	t.Helper()
	client := openOpenSSHTestClient(t)
	remotePath := filepath.ToSlash(filePath)
	info, err := client.Lstat(remotePath)
	if err != nil {
		t.Fatal(err)
	}
	service := Service{Open: func(_ context.Context, _ string) (Remote, error) { return client, nil }}
	plan, err := service.PrepareChmod(t.Context(), ChmodRequest{Alias: "fixture",
		Entries: []ChmodEntry{{Path: remotePath, ExpectedRevision: metadataRevision(info)}}, Options: options,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result, err := plan.Apply(t.Context(), plan.Revision); err != nil || result.Applied != result.Items {
		t.Fatalf("permission changes = %+v, %v", result, err)
	}
}

// createWithMode は、umask と親フォルダに左右されない権限で項目を作る。
func createWithMode(t *testing.T, filePath string, mode os.FileMode) {
	t.Helper()
	var err error
	if mode.IsDir() {
		err = os.Mkdir(filePath, 0o700)
	} else {
		err = os.WriteFile(filePath, []byte("fixture"), 0o600)
	}
	if err == nil {
		err = os.Chmod(filePath, mode&^os.ModeType)
	}
	if err != nil {
		t.Fatal(err)
	}
	if kept := modeOf(t, filePath); kept != mode {
		t.Skipf("this file system keeps %v instead of %v", kept, mode)
	}
}

func modeOf(t *testing.T, filePath string) os.FileMode {
	t.Helper()
	info, err := os.Lstat(filePath)
	if err != nil {
		t.Fatal(err)
	}
	return info.Mode()
}

func TestOpenSSHPermissionChangesKeepTheSpecialBitsOfDirectoriesAndClearThoseOfFiles(t *testing.T) {
	const specialBits = os.ModeSetuid | os.ModeSetgid | os.ModeSticky
	for _, change := range []struct {
		name          string
		before, after os.FileMode
	}{
		{"a shared directory keeps its group for new files", os.ModeDir | os.ModeSetgid | 0o770, os.ModeDir | os.ModeSetgid | 0o755},
		{"a public directory keeps others from deleting its files", os.ModeDir | os.ModeSticky | 0o777, os.ModeDir | os.ModeSticky | 0o755},
		{"a directory keeps every special bit", os.ModeDir | specialBits | 0o700, os.ModeDir | specialBits | 0o755},
		{"a file no longer runs as its owner or group", os.ModeSetuid | os.ModeSetgid | 0o700, 0o755},
	} {
		t.Run(change.name, func(t *testing.T) {
			target := filepath.Join(newOpenSSHFixtureDirectory(t), "target")
			createWithMode(t, target, change.before)
			chmodThroughPlan(t, target, ChmodOptions{FileMode: 0o755, DirectoryMode: 0o755})
			if after := modeOf(t, target); after != change.after {
				t.Fatalf("mode = %v; expected %v", after, change.after)
			}
		})
	}
}

func TestOpenSSHRecursivePermissionChangesKeepTheSpecialBitsOfEveryDirectory(t *testing.T) {
	root := filepath.Join(newOpenSSHFixtureDirectory(t), "shared")
	nested := filepath.Join(root, "nested")
	program := filepath.Join(nested, "program")
	createWithMode(t, root, os.ModeDir|os.ModeSetgid|0o770)
	createWithMode(t, nested, os.ModeDir|os.ModeSetgid|0o770)
	createWithMode(t, program, os.ModeSetuid|0o700)
	chmodThroughPlan(t, root, ChmodOptions{FileMode: 0o640, DirectoryMode: 0o750, Recursive: true})
	for filePath, mode := range map[string]os.FileMode{
		root: os.ModeDir | os.ModeSetgid | 0o750, nested: os.ModeDir | os.ModeSetgid | 0o750, program: 0o640,
	} {
		if after := modeOf(t, filePath); after != mode {
			t.Fatalf("mode of %s = %v; expected %v", filePath, after, mode)
		}
	}
}

func TestOpenSSHFolderCopiesKeepTheGroupInheritedFromTheTargetDirectory(t *testing.T) {
	client := openOpenSSHTestClient(t)
	directory := newOpenSSHFixtureDirectory(t)
	source, shared := filepath.Join(directory, "source"), filepath.Join(directory, "shared")
	createWithMode(t, source, os.ModeDir|0o750)
	createWithMode(t, filepath.Join(source, "nested"), os.ModeDir|0o700)
	createWithMode(t, shared, os.ModeDir|os.ModeSetgid|0o770)
	made := filepath.Join(shared, "made")
	if err := os.Mkdir(made, 0o700); err != nil {
		t.Fatal(err)
	}
	if modeOf(t, made)&os.ModeSetgid == 0 {
		t.Skip("this file system does not hand the setgid bit down to new directories")
	}
	service := Service{Open: func(_ context.Context, _ string) (Remote, error) { return client, nil }}
	copied := filepath.Join(shared, "copied")
	if err := service.CopyRemote(t.Context(), RemoteTransferRequest{
		SourceAlias: "fixture", SourcePath: filepath.ToSlash(source), TargetAlias: "fixture", TargetPath: filepath.ToSlash(copied), Operation: RemoteCopy,
	}, func(int64) error { return nil }); err != nil {
		t.Fatal(err)
	}
	for filePath, mode := range map[string]os.FileMode{
		copied: os.ModeDir | os.ModeSetgid | 0o750, filepath.Join(copied, "nested"): os.ModeDir | os.ModeSetgid | 0o700,
	} {
		if after := modeOf(t, filePath); after != mode {
			t.Fatalf("mode of %s = %v; expected %v", filePath, after, mode)
		}
	}
}
