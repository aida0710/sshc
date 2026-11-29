package application

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/storage"
)

func TestMovingIntoADeclaredGroupDoesNotSayItCreatesTheFolder(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "work")
	hosts := []HostIdentity{{Path: "config", Alias: "bastion"}}

	for name, request := range map[string]EditRequest{
		"move": {Kind: EditMove, Path: "config", Base: readFile(t, workspace, "config"), Alias: "bastion", DestinationGroup: "work"},
		"move hosts": {
			Kind: EditMoveHosts, DestinationGroup: "work", Hosts: hosts, Bases: fileBases(t, workspace, hosts),
		},
	} {
		preview, err := service.Preview(request)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if hasNotice(preview.Notices, NoticeGroupDirectoryCreated, "work") {
			t.Errorf("%s: notices = %#v, want no group_directory_created for a folder that exists", name, preview.Notices)
		}
	}
}

func TestMovingIntoAGroupWhoseFolderIsMissingCreatesTheFolder(t *testing.T) {
	hosts := []HostIdentity{{Path: "config", Alias: "bastion"}}
	for name, request := range map[string]func(*storage.Workspace) EditRequest{
		"move": func(workspace *storage.Workspace) EditRequest {
			return EditRequest{Kind: EditMove, Path: "config", Base: readFile(t, workspace, "config"), Alias: "bastion", DestinationGroup: "work"}
		},
		"move hosts": func(workspace *storage.Workspace) EditRequest {
			return EditRequest{Kind: EditMoveHosts, DestinationGroup: "work", Hosts: hosts, Bases: fileBases(t, workspace, hosts)}
		},
	} {
		t.Run(name, func(t *testing.T) {
			service, workspace := newTestService(t)
			declareGroup(t, service, "work")
			if err := os.Remove(filepath.Join(workspace.Root(), filepath.FromSlash(GroupDirectory("work")))); err != nil {
				t.Fatal(err)
			}

			saved, err := service.Save(request(workspace))
			if err != nil {
				t.Fatal(err)
			}
			if !hasNotice(saved.Preview.Notices, NoticeGroupDirectoryCreated, "work") {
				t.Errorf("notices = %#v, want group_directory_created", saved.Preview.Notices)
			}
			if !strings.Contains(readFile(t, workspace, "connections/work/config.conf"), "Host bastion") {
				t.Error("bastion was not written into the recreated group folder")
			}
		})
	}
}
