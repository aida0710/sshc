package application

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/storage"
)

func newFileOpsService(t *testing.T) (*Service, string) {
	t.Helper()
	service, workspace := newTestService(t)
	entry := "# personal configuration\n" +
		"Include conf.d/*.conf\n" +
		"Include work/lon.conf\n" +
		"\n" +
		"Host bastion\n\tHostName 203.0.113.10\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "config"), []byte(entry), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := workspace.EnsureDirectory(filepath.Join(workspace.Root(), "work")); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(
		filepath.Join(workspace.Root(), "work", "lon.conf"),
		[]byte("Host lon\n\tHostName 198.51.100.7\n"), 0o600,
	); err != nil {
		t.Fatal(err)
	}
	return service, workspace.Root()
}

func readWorkspace(t *testing.T, root, relative string) string {
	t.Helper()
	body, err := os.ReadFile(filepath.Join(root, filepath.FromSlash(relative)))
	if err != nil {
		t.Fatalf("read %s: %v", relative, err)
	}
	return string(body)
}

func TestRenamingAFileCarriesTheIncludeThatNamedIt(t *testing.T) {
	service, root := newFileOpsService(t)
	base := readWorkspace(t, root, "work/lon.conf")

	result, err := service.Save(EditRequest{
		Kind: EditFileRename, Path: "work/lon.conf", Base: base,
		DestinationPath: "work/london.conf",
	})
	if err != nil {
		t.Fatalf("Save = %v", err)
	}

	if _, err := os.Stat(filepath.Join(root, "work", "lon.conf")); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the old file is still there: %v", err)
	}
	if got := readWorkspace(t, root, "work/london.conf"); got != base {
		t.Errorf("moved contents = %q, want %q", got, base)
	}
	entry := readWorkspace(t, root, "config")
	if !strings.Contains(entry, "Include work/london.conf") {
		t.Errorf("the Include was not carried:\n%s", entry)
	}
	if strings.Contains(entry, "work/lon.conf") {
		t.Errorf("the old Include is still there:\n%s", entry)
	}
	if !strings.Contains(entry, "Include conf.d/*.conf") {
		t.Errorf("the unrelated glob was disturbed:\n%s", entry)
	}
	if len(result.Written) == 0 {
		t.Error("the result named nothing written")
	}
}

func TestDeletingAFileRemovesTheIncludeThatNamedIt(t *testing.T) {
	service, root := newFileOpsService(t)
	base := readWorkspace(t, root, "work/lon.conf")

	if _, err := service.Save(EditRequest{
		Kind: EditFileDelete, Path: "work/lon.conf", Base: base,
	}); err != nil {
		t.Fatalf("Save = %v", err)
	}

	if _, err := os.Stat(filepath.Join(root, "work", "lon.conf")); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the file is still there: %v", err)
	}
	entry := readWorkspace(t, root, "config")
	if strings.Contains(entry, "lon.conf") {
		t.Errorf("an Include still names the deleted file:\n%s", entry)
	}
	if !strings.Contains(entry, "Host bastion") {
		t.Errorf("the rest of the entry file did not survive:\n%s", entry)
	}
}

// newSharedIncludeService は、1 つの Include の行が work/lon.conf とほかのファイルを読む設定を作る。
func newSharedIncludeService(t *testing.T, includeLine string) (*Service, string) {
	t.Helper()
	service, root := newFileOpsService(t)
	entry := includeLine + "\nHost bastion\n\tHostName 203.0.113.10\n"
	if err := os.WriteFile(filepath.Join(root, "config"), []byte(entry), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "home net.conf"), []byte("Host pelican\n\tHostName 198.51.100.8\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return service, root
}

func TestFileRenameは同じIncludeの行のほかのファイルとコメントを残す(t *testing.T) {
	for _, test := range []struct{ name, before, after string }{
		{
			name:   "ほかのファイルが後ろにある",
			before: "Include work/lon.conf \"home net.conf\"  # memo",
			after:  "Include work/london.conf \"home net.conf\"  # memo",
		},
		{
			name:   "ワイルドカードが前にある",
			before: "Include conf.d/*.conf   work/lon.conf",
			after:  "Include conf.d/*.conf   work/london.conf",
		},
		{
			name:   "ファイルが1つでコメントがある",
			before: "Include=work/lon.conf # memo",
			after:  "Include=work/london.conf # memo",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			service, root := newSharedIncludeService(t, test.before)
			if _, err := service.Save(EditRequest{
				Kind: EditFileRename, Path: "work/lon.conf", Base: readWorkspace(t, root, "work/lon.conf"),
				DestinationPath: "work/london.conf",
			}); err != nil {
				t.Fatalf("Save = %v", err)
			}
			want := test.after + "\nHost bastion\n\tHostName 203.0.113.10\n"
			if entry := readWorkspace(t, root, "config"); entry != want {
				t.Errorf("config =\n%q\nwant\n%q", entry, want)
			}
		})
	}
}

func TestFileDeleteは同じIncludeの行のほかのファイルとコメントを残す(t *testing.T) {
	const rest = "Host bastion\n\tHostName 203.0.113.10\n"
	for _, test := range []struct{ name, before, want string }{
		{
			name:   "消すファイルが先頭にある",
			before: "Include work/lon.conf \"home net.conf\"  # memo",
			want:   "Include \"home net.conf\"  # memo\n" + rest,
		},
		{
			name:   "消すファイルが最後にある",
			before: "Include conf.d/*.conf work/lon.conf # memo",
			want:   "Include conf.d/*.conf # memo\n" + rest,
		},
		{
			name:   "同じファイルを2回書いている",
			before: "Include work/lon.conf work/lon.conf",
			want:   rest,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			service, root := newSharedIncludeService(t, test.before)
			if _, err := service.Save(EditRequest{
				Kind: EditFileDelete, Path: "work/lon.conf", Base: readWorkspace(t, root, "work/lon.conf"),
			}); err != nil {
				t.Fatalf("Save = %v", err)
			}
			if entry := readWorkspace(t, root, "config"); entry != test.want {
				t.Errorf("config =\n%q\nwant\n%q", entry, test.want)
			}
		})
	}
}

func TestADeletedFileCanBeRestoredFromHistory(t *testing.T) {
	service, root := newFileOpsService(t)
	base := readWorkspace(t, root, "work/lon.conf")

	result, err := service.Save(EditRequest{Kind: EditFileDelete, Path: "work/lon.conf", Base: base})
	if err != nil {
		t.Fatalf("Save = %v", err)
	}

	history, err := service.History()
	if err != nil {
		t.Fatal(err)
	}
	var restorable []string
	for _, entry := range history {
		if entry.ID == result.TransactionID {
			restorable = entry.Restorable
		}
	}
	found := false
	for _, path := range restorable {
		if path == "work/lon.conf" {
			found = true
		}
	}
	if !found {
		t.Fatalf("History does not offer the deleted file back: %#v", restorable)
	}

	if _, err := service.Restore(RestoreRequest{TransactionID: result.TransactionID, Path: "work/lon.conf"}); err != nil {
		t.Fatalf("Restore = %v", err)
	}
	if got := readWorkspace(t, root, "work/lon.conf"); got != base {
		t.Errorf("restored contents = %q, want %q", got, base)
	}
}

func Testファイルを消すとその中の接続先のsshc固有の設定も消えHistoryから戻すと設定も戻る(t *testing.T) {
	service, root := newFileOpsService(t)
	metadata := loadMetadata(t, service)
	kept := HostMetadata{Identity: HostIdentity{Path: "config", Alias: "bastion"}, Tags: []string{"jump"}}
	metadata.Hosts = []HostMetadata{
		{Identity: HostIdentity{Path: "work/lon.conf", Alias: "lon"}, Tags: []string{"eu"}},
		kept,
	}
	seedMetadata(t, service, metadata)

	result, err := service.Save(EditRequest{
		Kind: EditFileDelete, Path: "work/lon.conf", Base: readWorkspace(t, root, "work/lon.conf"),
	})
	if err != nil {
		t.Fatalf("Save = %v", err)
	}

	if hosts := loadMetadata(t, service).Hosts; len(hosts) != 1 || hosts[0].Identity != kept.Identity {
		t.Errorf("metadata hosts = %#v, want only %#v", hosts, kept.Identity)
	}
	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	for _, notice := range overview.Notices {
		if notice.Code == NoticeOrphanMetadata {
			t.Errorf("the deleted file left a setting with no connection: %#v", notice)
		}
	}

	// 消したあとに別の設定が変わっていても、ファイルを History から戻すと、そのファイルの接続先の設定だけが戻る。
	later := loadMetadata(t, service)
	later.Hosts[0].Tags = []string{"jump", "later"}
	seedMetadata(t, service, later)
	if _, err := service.Restore(RestoreRequest{TransactionID: result.TransactionID, Path: "work/lon.conf"}); err != nil {
		t.Fatalf("Restore = %v", err)
	}
	restored := loadMetadata(t, service).Hosts
	if len(restored) != 2 {
		t.Fatalf("metadata hosts after the restore = %#v, want the kept one and the restored one", restored)
	}
	if got := restored[0].Tags; len(got) != 2 {
		t.Errorf("the restore undid a later change: tags = %v", got)
	}
	if got := restored[1]; got.Identity != (HostIdentity{Path: "work/lon.conf", Alias: "lon"}) || len(got.Tags) != 1 || got.Tags[0] != "eu" {
		t.Errorf("the restored setting = %#v, want lon with its tag", got)
	}
}

func TestTheEntryFileIsNotRenamedOrDeletedHere(t *testing.T) {
	service, root := newFileOpsService(t)
	base := readWorkspace(t, root, "config")

	for name, request := range map[string]EditRequest{
		"rename": {Kind: EditFileRename, Path: "config", Base: base, DestinationPath: "config.old"},
		"delete": {Kind: EditFileDelete, Path: "config", Base: base},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := service.Save(request); !errors.Is(err, ErrCannotTouchEntryFile) {
				t.Fatalf("Save = %v, want ErrCannotTouchEntryFile", err)
			}
			if got := readWorkspace(t, root, "config"); got != base {
				t.Error("the entry file changed anyway")
			}
		})
	}
}

func TestARenameOntoAnExistingFileIsRefusedAndWritesNothing(t *testing.T) {
	service, root := newFileOpsService(t)
	base := readWorkspace(t, root, "work/lon.conf")
	existing := readWorkspace(t, root, "conf.d/10-home.conf")

	if _, err := service.Save(EditRequest{
		Kind: EditFileRename, Path: "work/lon.conf", Base: base,
		DestinationPath: "conf.d/10-home.conf",
	}); !errors.Is(err, ErrDestinationExists) {
		t.Fatalf("Save = %v, want ErrDestinationExists", err)
	}
	if got := readWorkspace(t, root, "conf.d/10-home.conf"); got != existing {
		t.Error("the destination was overwritten by a refused rename")
	}
	if got := readWorkspace(t, root, "work/lon.conf"); got != base {
		t.Error("the source was disturbed by a refused rename")
	}
}

func TestARenameWhoseBaseIsStaleIsAConflict(t *testing.T) {
	service, root := newFileOpsService(t)
	_ = root

	var conflict *ConflictError
	_, err := service.Save(EditRequest{
		Kind: EditFileRename, Path: "work/lon.conf",
		Base:            "something else entirely\n",
		DestinationPath: "work/london.conf",
	})
	if !errors.As(err, &conflict) {
		t.Fatalf("Save = %v, want a conflict", err)
	}
}

func TestRenamingOutOfAGlobsReachIsReported(t *testing.T) {
	service, root := newFileOpsService(t)
	base := readWorkspace(t, root, "conf.d/10-home.conf")

	preview, err := service.Preview(EditRequest{
		Kind: EditFileRename, Path: "conf.d/10-home.conf", Base: base,
		DestinationPath: "10-home.conf",
	})
	if err != nil {
		t.Fatalf("Preview = %v", err)
	}
	codes := map[string]bool{}
	for _, notice := range preview.Notices {
		codes[notice.Code] = true
	}
	if !codes[NoticeIncludeNoLongerMatches] && !codes[NoticeIncludeNowUnreached] {
		t.Errorf("nothing warned that the file leaves the configuration: %#v", preview.Notices)
	}
}

func TestRenamingAFile行き先がsshのフォルダの直下でも保存できる(t *testing.T) {
	const original = "work/lon.conf"
	for name, rename := range map[string]struct{ from, to string }{
		"フォルダの中から直下へ移す":  {from: original, to: "lon.conf"},
		"直下のファイルの名前を変える": {from: "lon.conf", to: "london.conf"},
	} {
		t.Run(name, func(t *testing.T) {
			service, root := newFileOpsService(t)
			contents := readWorkspace(t, root, original)
			if rename.from != original {
				if err := os.WriteFile(filepath.Join(root, rename.from), []byte(contents), 0o600); err != nil {
					t.Fatal(err)
				}
			}

			if _, err := service.Save(EditRequest{
				Kind: EditFileRename, Path: rename.from, Base: contents, DestinationPath: rename.to,
			}); err != nil {
				t.Fatalf("Save = %v", err)
			}

			if got := readWorkspace(t, root, rename.to); got != contents {
				t.Errorf("%s = %q, want %q", rename.to, got, contents)
			}
			if _, err := os.Lstat(filepath.Join(root, filepath.FromSlash(rename.from))); !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("%s is still there: %v", rename.from, err)
			}
		})
	}
}

func TestRenamingWithinAGlobsReachIsNotReported(t *testing.T) {
	service, root := newFileOpsService(t)
	base := readWorkspace(t, root, "conf.d/10-home.conf")

	preview, err := service.Preview(EditRequest{
		Kind: EditFileRename, Path: "conf.d/10-home.conf", Base: base,
		DestinationPath: "conf.d/20-home.conf",
	})
	if err != nil {
		t.Fatalf("Preview = %v", err)
	}
	for _, notice := range preview.Notices {
		if notice.Code == NoticeIncludeNoLongerMatches || notice.Code == NoticeIncludeNowUnreached {
			t.Errorf("a rename the glob still covers was reported: %#v", preview.Notices)
		}
	}
}

func TestPreviewOfADeleteWritesNothing(t *testing.T) {
	service, root := newFileOpsService(t)
	base := readWorkspace(t, root, "work/lon.conf")
	entry := readWorkspace(t, root, "config")

	preview, err := service.Preview(EditRequest{Kind: EditFileDelete, Path: "work/lon.conf", Base: base})
	if err != nil {
		t.Fatalf("Preview = %v", err)
	}
	if len(preview.Diffs) < 2 {
		t.Errorf("the preview showed %d diffs, want the file and the Include", len(preview.Diffs))
	}
	if got := readWorkspace(t, root, "work/lon.conf"); got != base {
		t.Error("Preview deleted the file")
	}
	if got := readWorkspace(t, root, "config"); got != entry {
		t.Error("Preview edited the entry file")
	}
}

func TestDirectoryCreateMakesOneAndRefusesAnExistingPath(t *testing.T) {
	service, workspace := newTestService(t)

	if _, err := service.Save(EditRequest{Kind: EditDirectoryCreate, Path: "conf.d/eu"}); err != nil {
		t.Fatalf("Save = %v", err)
	}
	info, err := os.Stat(filepath.Join(workspace.Root(), "conf.d", "eu"))
	if err != nil || !info.IsDir() {
		t.Fatalf("the directory is not there: %v", err)
	}
	if _, err := service.Save(EditRequest{Kind: EditDirectoryCreate, Path: "conf.d/eu"}); !errors.Is(err, ErrDestinationExists) {
		t.Errorf("creating it twice = %v, want ErrDestinationExists", err)
	}
}

// The API promises diffs as a list: the screen refuses a preview whose diffs are null, and would call a
// directory that was made or removed a failure.
func TestDirectoryOperationsReportAnEmptyListOfDiffs(t *testing.T) {
	service, _ := newTestService(t)

	for _, request := range []EditRequest{
		{Kind: EditDirectoryCreate, Path: "conf.d/eu"},
		{Kind: EditDirectoryDelete, Path: "conf.d/eu"},
	} {
		result, err := service.Save(request)
		if err != nil {
			t.Fatalf("Save(%s) = %v", request.Kind, err)
		}
		encoded, err := json.Marshal(result.Preview)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(encoded), `"diffs":[]`) {
			t.Errorf("%s preview = %s, want an empty list of diffs", request.Kind, encoded)
		}
	}
}

func TestDirectoryDeleteTakesAnEmptyOneAndRefusesAFullOne(t *testing.T) {
	service, workspace := newTestService(t)
	if err := os.MkdirAll(filepath.Join(workspace.Root(), "conf.d", "empty"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(workspace.Root(), "conf.d", "full"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workspace.Root(), "conf.d", "full", "a.conf"), []byte("Host a\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	if _, err := service.Save(EditRequest{Kind: EditDirectoryDelete, Path: "conf.d/empty"}); err != nil {
		t.Fatalf("Save = %v", err)
	}
	if _, err := os.Stat(filepath.Join(workspace.Root(), "conf.d", "empty")); !os.IsNotExist(err) {
		t.Errorf("the empty directory is still there: %v", err)
	}

	if _, err := service.Save(EditRequest{Kind: EditDirectoryDelete, Path: "conf.d/full"}); !errors.Is(err, storage.ErrDirectoryNotEmpty) {
		t.Errorf("deleting a full directory = %v, want ErrDirectoryNotEmpty", err)
	}
	if _, err := os.Stat(filepath.Join(workspace.Root(), "conf.d", "full", "a.conf")); err != nil {
		t.Errorf("the file inside was touched: %v", err)
	}
}

func TestDirectoryDeleteRefusesADeclaredGroupAndSaysWhichOne(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "work")
	writeGroupFile(t, workspace, "work", "web.conf", "Host web-1\n")

	_, err := service.Save(EditRequest{Kind: EditDirectoryDelete, Path: "connections/work"})
	var declared *GroupDeclaredError
	if !errors.As(err, &declared) {
		t.Fatalf("deleting a declared group = %v, want GroupDeclaredError", err)
	}
	if declared.Group != "work" {
		t.Errorf("group = %q, want work", declared.Group)
	}
	if _, statErr := os.Stat(filepath.Join(workspace.Root(), "connections", "work")); statErr != nil {
		t.Errorf("the group directory was touched: %v", statErr)
	}
}
