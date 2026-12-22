package application

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/storage"
)

func assertNoNotice(t *testing.T, service *Service, code string) {
	t.Helper()
	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	for _, notice := range overview.Notices {
		if notice.Code == code {
			t.Errorf("the overview still warns: %#v", notice)
		}
	}
}

func assertFileGone(t *testing.T, workspace *storage.Workspace, relative string) {
	t.Helper()
	if _, err := os.Lstat(filepath.Join(workspace.Root(), filepath.FromSlash(relative))); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("%s is still there (Lstat error = %v)", relative, err)
	}
}

func TestDeleteHosts接続先を消すとそのsshc固有の設定も消えHistoryから戻すと設定も戻る(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab")
	path := writeGroupFile(t, workspace, "lab", "hosts.conf",
		"Host r100\n\tHostName 203.0.113.20\n\nHost mirage\n\tHostName 203.0.113.21\n")
	deleted := HostIdentity{Path: path, Alias: "r100"}
	kept := HostIdentity{Path: path, Alias: "mirage"}
	metadata := loadMetadata(t, service)
	metadata.Hosts = []HostMetadata{{Identity: deleted, Tags: []string{"gpu"}}, {Identity: kept, Tags: []string{"storage"}}}
	seedMetadata(t, service, metadata)

	hosts := []HostIdentity{deleted}
	result, err := service.Save(EditRequest{Kind: EditDeleteHosts, Hosts: hosts, Bases: fileBases(t, workspace, hosts)})
	if err != nil {
		t.Fatalf("Save = %v", err)
	}

	if remaining := loadMetadata(t, service).Hosts; len(remaining) != 1 || remaining[0].Identity != kept {
		t.Errorf("metadata hosts = %#v, want only %#v", remaining, kept)
	}
	assertNoNotice(t, service, NoticeOrphanMetadata)

	if _, err := service.Restore(RestoreRequest{TransactionID: result.TransactionID, Path: path}); err != nil {
		t.Fatalf("Restore = %v", err)
	}
	restored := loadMetadata(t, service).Hosts
	if index := hostMetadataIndex(restored, deleted); index < 0 || len(restored[index].Tags) != 1 || restored[index].Tags[0] != "gpu" {
		t.Errorf("metadata hosts after the restore = %#v, want r100 back with its tag", restored)
	}
	assertNoNotice(t, service, NoticeOrphanMetadata)
}

func TestHostEditsグループのファイルから最後の接続先が無くなるとファイルも消える(t *testing.T) {
	emptyingEdits := map[string]func(path string, base string) EditRequest{
		"接続先を消す": func(path, base string) EditRequest {
			return EditRequest{
				Kind: EditDeleteHosts, Hosts: []HostIdentity{{Path: path, Alias: "r100"}},
				Bases: []FileBase{{Path: path, Base: base}},
			}
		},
		"まとめて別のグループへ移す": func(path, base string) EditRequest {
			return EditRequest{
				Kind: EditMoveHosts, Hosts: []HostIdentity{{Path: path, Alias: "r100"}},
				Bases: []FileBase{{Path: path, Base: base}}, DestinationGroup: "office",
			}
		},
		"1件を別のグループへ移す": func(path, base string) EditRequest {
			return EditRequest{Kind: EditMove, Path: path, Base: base, Alias: "r100", DestinationGroup: "office"}
		},
	}
	for name, edit := range emptyingEdits {
		t.Run(name, func(t *testing.T) {
			service, workspace := newTestService(t)
			declareGroup(t, service, "lab", "office")
			const contents = "Host r100\n\tHostName 203.0.113.20\n"
			path := writeGroupFile(t, workspace, "lab", "r100.conf", contents)

			result, err := service.Save(edit(path, contents))
			if err != nil {
				t.Fatalf("Save = %v", err)
			}

			assertFileGone(t, workspace, path)
			if _, err := os.Lstat(filepath.Join(workspace.Root(), "connections", "lab")); err != nil {
				t.Errorf("the group's folder went with its last file: %v", err)
			}
			if _, err := service.Restore(RestoreRequest{TransactionID: result.TransactionID, Path: path}); err != nil {
				t.Fatalf("Restore = %v", err)
			}
			if got := readFile(t, workspace, path); got != contents {
				t.Errorf("restored contents = %q, want %q", got, contents)
			}
		})
	}
}

func TestHostEdits空にならないファイルとグループの外のファイルは残る(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab")
	commented := writeGroupFile(t, workspace, "lab", "r100.conf", "# rack 3\n\nHost r100\n\tHostName 203.0.113.20\n")
	// グループの外のファイルは、ユーザーが Include 行で名指ししていることがあるので、空になっても残す。
	outside := HostIdentity{Path: "conf.d/10-home.conf", Alias: "nas"}

	hosts := []HostIdentity{{Path: commented, Alias: "r100"}, outside}
	if _, err := service.Save(EditRequest{Kind: EditDeleteHosts, Hosts: hosts, Bases: fileBases(t, workspace, hosts)}); err != nil {
		t.Fatalf("Save = %v", err)
	}

	if got := readFile(t, workspace, commented); got != "# rack 3\n\n" {
		t.Errorf("the file with a comment = %q, want the comment kept", got)
	}
	if got := readFile(t, workspace, outside.Path); got != "" {
		t.Errorf("the file outside a group = %q, want it kept empty", got)
	}
}
