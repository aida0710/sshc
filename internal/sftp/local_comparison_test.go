package sftp_test

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"sshc/internal/sftp"
)

func TestLocalAndRemoteComparisonReportsNestedDifferencesWithoutWriting(t *testing.T) {
	folder := t.TempDir()
	if err := os.Mkdir(filepath.Join(folder, "nested"), 0o755); err != nil {
		t.Fatal(err)
	}
	localFile := filepath.Join(folder, "nested", "same.txt")
	if err := os.WriteFile(localFile, []byte("same"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(localFile, testTime, testTime); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(folder, "local.txt"), []byte("local"), 0o600); err != nil {
		t.Fatal(err)
	}
	localInfo, err := os.Stat(localFile)
	if err != nil {
		t.Fatal(err)
	}
	remote := remoteWith(map[string]node{
		"/work":                 directory("work"),
		"/work/nested":          directory("nested"),
		"/work/nested/same.txt": {name: "same.txt", mode: localInfo.Mode(), content: []byte("same"), modTime: testTime},
		"/work/remote.txt":      file("remote.txt", "remote", 0o600),
	})
	openedAliases := []string{}
	service := sftp.Service{Open: func(_ context.Context, alias string) (sftp.Remote, error) {
		openedAliases = append(openedAliases, alias)
		return remote, nil
	}}
	comparison, err := service.CompareDirectories(context.Background(), sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: filepath.ToSlash(folder)}, Right: sftp.ComparisonLocation{Alias: "edge", Path: "/work"}})
	if err != nil {
		t.Fatal(err)
	}
	statuses := comparisonStatuses(comparison)
	if statuses["nested/same.txt"] != sftp.DirectorySame || statuses["local.txt"] != sftp.DirectoryLeftOnly || statuses["remote.txt"] != sftp.DirectoryRightOnly {
		t.Fatalf("comparison = %#v", statuses)
	}
	if len(openedAliases) != 1 || openedAliases[0] != "edge" {
		t.Fatalf("opened aliases = %v", openedAliases)
	}
	contents, err := os.ReadFile(localFile)
	if err != nil || string(contents) != "same" {
		t.Fatalf("local contents after comparison = %q, %v", contents, err)
	}
}

// writeLocalFile は、更新日時と権限を決めたローカルのファイルを作る。
func writeLocalFile(t *testing.T, filename string, metadata node) {
	t.Helper()
	if err := os.WriteFile(filename, metadata.content, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(filename, metadata.modTime, metadata.modTime); err != nil {
		t.Fatal(err)
	}
	if err := os.Chmod(filename, metadata.mode); err != nil {
		t.Fatal(err)
	}
}

func TestAFileUploadedWithoutItsFractionOfASecondComparesAsTheSame(t *testing.T) {
	folder := t.TempDir()
	// SFTP は、アップロードしたファイルの更新日時を秒までしか残さない。
	writeLocalFile(t, filepath.Join(folder, "uploaded.txt"), node{mode: 0o644, content: []byte("same"), modTime: testTime.Add(123 * time.Millisecond)})
	writeLocalFile(t, filepath.Join(folder, "edited.txt"), node{mode: 0o644, content: []byte("same"), modTime: testTime.Add(time.Second)})
	service := serviceFor(remoteWith(map[string]node{
		"/work": directory("work"), "/work/uploaded.txt": file("uploaded.txt", "same", 0o644), "/work/edited.txt": file("edited.txt", "same", 0o644),
	}))
	comparison, err := service.CompareDirectories(t.Context(), sftp.CompareOptions{
		Left: sftp.ComparisonLocation{Alias: sftp.LocalAlias, Path: filepath.ToSlash(folder)}, Right: sftp.ComparisonLocation{Alias: "edge", Path: "/work"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if statuses := comparisonStatuses(comparison); statuses["uploaded.txt"] != sftp.DirectorySame || statuses["edited.txt"] != sftp.DirectoryDifferent {
		t.Fatalf("comparison = %v", statuses)
	}
}

func TestALocalFileDifferingOnlyInPermissionsIsChangedExceptOnWindows(t *testing.T) {
	folder := t.TempDir()
	writeLocalFile(t, filepath.Join(folder, "notes.txt"), node{mode: 0o600, content: []byte("same"), modTime: testTime})
	service := serviceFor(remoteWith(map[string]node{"/work": directory("work"), "/work/notes.txt": file("notes.txt", "same", 0o644)}))
	comparison, err := service.CompareDirectories(t.Context(), sftp.CompareOptions{
		Left: sftp.ComparisonLocation{Alias: "edge", Path: "/work"}, Right: sftp.ComparisonLocation{Alias: sftp.LocalAlias, Path: filepath.ToSlash(folder)},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := sftp.DirectoryDifferent
	if runtime.GOOS == "windows" {
		want = sftp.DirectorySame
	}
	if status := comparisonStatuses(comparison)["notes.txt"]; status != want {
		t.Fatalf("status = %s, want %s", status, want)
	}
}

func TestLocalComparisonListsLinksWithoutFollowingTheirTargets(t *testing.T) {
	left, right, outside := t.TempDir(), t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "private.txt"), []byte("outside"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(left, "link")); err != nil {
		t.Skipf("symlink fixture is unavailable: %v", err)
	}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
		t.Fatal("local comparison opened an SSH connection")
		return nil, fs.ErrInvalid
	}}
	comparison, err := service.CompareDirectories(context.Background(), sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: filepath.ToSlash(left)}, Right: sftp.ComparisonLocation{Alias: "sshc://local", Path: filepath.ToSlash(right)}})
	if err != nil {
		t.Fatal(err)
	}
	if len(comparison.Entries) != 1 || comparison.Entries[0].RelativePath != "link" || comparison.Entries[0].Left.Type != sftp.EntrySymlink {
		t.Fatalf("comparison followed a link: %+v", comparison.Entries)
	}
	if _, err := os.Stat(filepath.Join(outside, "private.txt")); err != nil {
		t.Fatal(err)
	}
}

func TestLocalComparisonRejectsRelativePathsAndHonorsCancellation(t *testing.T) {
	service := sftp.Service{}
	folder := filepath.ToSlash(t.TempDir())
	if _, err := service.CompareDirectories(context.Background(), sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: "relative"}, Right: sftp.ComparisonLocation{Alias: "sshc://local", Path: folder}}); !errors.Is(err, sftp.ErrInvalidPath) {
		t.Fatalf("relative comparison = %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := service.CompareDirectories(ctx, sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: folder}, Right: sftp.ComparisonLocation{Alias: "sshc://local", Path: folder}}); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled comparison = %v", err)
	}
}

func TestLocalComparisonReportsSizeAndModificationTimeChanges(t *testing.T) {
	left, right := t.TempDir(), t.TempDir()
	for _, fixture := range []struct {
		folder, contents string
		modified         time.Time
	}{{left, "short", testTime}, {right, "longer", testTime.Add(time.Second)}} {
		filename := filepath.Join(fixture.folder, "changed.txt")
		if err := os.WriteFile(filename, []byte(fixture.contents), 0o600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(filename, fixture.modified, fixture.modified); err != nil {
			t.Fatal(err)
		}
	}
	comparison, err := (sftp.Service{}).CompareDirectories(context.Background(), sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: filepath.ToSlash(left)}, Right: sftp.ComparisonLocation{Alias: "sshc://local", Path: filepath.ToSlash(right)}})
	if err != nil {
		t.Fatal(err)
	}
	if comparisonStatuses(comparison)["changed.txt"] != sftp.DirectoryDifferent {
		t.Fatalf("comparison = %+v", comparison.Entries)
	}
}

func TestLocalComparisonAccepts20000EntriesAndRejects20001(t *testing.T) {
	// Include a directory so the overflow is reached in a later directory read.
	const comparisonLimit = 20_000
	left, right := t.TempDir(), t.TempDir()
	nested := filepath.Join(left, "nested")
	if err := os.Mkdir(nested, 0o700); err != nil {
		t.Fatal(err)
	}
	for index := range comparisonLimit - 1 {
		filename := filepath.Join(left, fmt.Sprintf("file-%05d", index))
		if err := os.WriteFile(filename, nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	leftPath, rightPath := filepath.ToSlash(left), filepath.ToSlash(right)
	t.Run("20000 entries succeed", func(t *testing.T) {
		comparison, err := (sftp.Service{}).CompareDirectories(t.Context(), sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: leftPath}, Right: sftp.ComparisonLocation{Alias: "sshc://local", Path: rightPath}})
		if err != nil || len(comparison.Entries) != comparisonLimit {
			t.Fatalf("20,000 entries: count = %d, err = %v", len(comparison.Entries), err)
		}
	})
	t.Run("20001 combined entries fail", func(t *testing.T) {
		if err := os.WriteFile(filepath.Join(right, "right-only"), nil, 0o600); err != nil {
			t.Fatal(err)
		}
		comparison, err := (sftp.Service{}).CompareDirectories(t.Context(), sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: leftPath}, Right: sftp.ComparisonLocation{Alias: "sshc://local", Path: rightPath}})
		if !errors.Is(err, sftp.ErrCompareLimit) || len(comparison.Entries) != 0 {
			t.Fatalf("20,001 combined entries: count = %d, err = %v", len(comparison.Entries), err)
		}
	})
	t.Run("20001 tree entries fail before opening the other side", func(t *testing.T) {
		if err := os.WriteFile(filepath.Join(nested, "overflow"), nil, 0o600); err != nil {
			t.Fatal(err)
		}
		service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
			t.Fatal("comparison opened the other side after exhausting the local budget")
			return nil, fs.ErrInvalid
		}}
		comparison, err := service.CompareDirectories(t.Context(), sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: leftPath}, Right: sftp.ComparisonLocation{Alias: "edge", Path: "/work"}})
		if !errors.Is(err, sftp.ErrCompareLimit) || len(comparison.Entries) != 0 {
			t.Fatalf("20,001 tree entries: count = %d, err = %v", len(comparison.Entries), err)
		}
	})
}

func TestLocalComparisonHidesInternalNamesAndKeepsOrdinaryDotFiles(t *testing.T) {
	left, right := t.TempDir(), t.TempDir()
	for _, name := range []string{".file.sshc-upload-12345678.part", ".file.sshc-0123456789abcdef01234567.tmp", ".ordinary"} {
		if err := os.WriteFile(filepath.Join(left, name), nil, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	comparison, err := (sftp.Service{}).CompareDirectories(t.Context(), sftp.CompareOptions{Left: sftp.ComparisonLocation{Alias: "sshc://local", Path: filepath.ToSlash(left)}, Right: sftp.ComparisonLocation{Alias: "sshc://local", Path: filepath.ToSlash(right)}})
	if err != nil {
		t.Fatal(err)
	}
	if len(comparison.Entries) != 1 || comparison.Entries[0].RelativePath != ".ordinary" {
		t.Fatalf("comparison = %+v, want only the ordinary dot file", comparison.Entries)
	}
}

func comparisonStatuses(comparison sftp.DirectoryComparison) map[string]sftp.DirectoryDifferenceStatus {
	statuses := make(map[string]sftp.DirectoryDifferenceStatus)
	for _, difference := range comparison.Entries {
		statuses[difference.RelativePath] = difference.Status
	}
	return statuses
}
