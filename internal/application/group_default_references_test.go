package application

import (
	"slices"
	"strings"
	"testing"

	"sshc/internal/keys"
	"sshc/internal/platform/windowsacl/acltest"
	"sshc/internal/storage"
)

func saveGroups(t *testing.T, service *Service, groups ...GroupMetadata) {
	t.Helper()
	base := loadMetadata(t, service).Groups
	if _, err := service.Save(EditRequest{Kind: EditGroups, GroupsBase: base, Groups: groups}); err != nil {
		t.Fatal(err)
	}
}

// expectGroupDefault は、グループの編集欄が読む metadata.json の、グループ name の keyword の既定値を確かめる。
func expectGroupDefault(t *testing.T, service *Service, name string, want Setting) {
	t.Helper()
	for _, group := range loadMetadata(t, service).Groups {
		if group.Name != name {
			continue
		}
		for _, setting := range group.Settings {
			if setting.Keyword == want.Keyword && slices.Equal(setting.Values, want.Values) {
				return
			}
		}
		t.Errorf("group %s has the defaults %v, want %v among them", name, group.Settings, want)
		return
	}
	t.Errorf("group %s is not in the metadata", name)
}

// expectGroupsFileAfterTheNextSave は、グループ group に接続先をもう1つ作って groups.sshc.conf を作り直し、その
// メンバーの行に line があることを確かめる。
func expectGroupsFileAfterTheNextSave(t *testing.T, service *Service, workspace *storage.Workspace, group, line string) {
	t.Helper()
	request := askOnConnectRequest()
	request.Group = group
	if _, err := service.CreateConnection(nil, request); err != nil {
		t.Fatal(err)
	}
	compiled := readFile(t, workspace, DefaultGroupsFile)
	if !strings.Contains(compiled, "lab-node") || !strings.Contains(compiled, "\t"+line+"\n") {
		t.Errorf("groups file after the next save lacks %q:\n%s", line, compiled)
	}
}

func TestRenamingAGroupKeepsEveryGroupsDefaultKeyPointingAtTheMovedKey(t *testing.T) {
	service, workspace := groupRenameFixture(t)
	saveGroups(t, service,
		GroupMetadata{Name: "work", Settings: []Setting{
			{Keyword: "IdentityFile", Values: []string{"~/.ssh/keys/work/id_work"}},
			{Keyword: "CertificateFile", Values: []string{"~/.ssh/keys/work/id_work.pub"}},
		}},
		GroupMetadata{Name: "work/eu"},
		GroupMetadata{Name: "archive", Settings: []Setting{{Keyword: "IdentityFile", Values: []string{"%d/.ssh/keys/work/id_work"}}}},
		GroupMetadata{Name: "lab", Settings: []Setting{{Keyword: "IdentityFile", Values: []string{"~/.ssh/keys/workshop/id_work"}}}},
	)

	if _, err := service.RenameGroup(keyInventory(t, workspace), GroupRenameRequest{From: "work", To: "jobs"}); err != nil {
		t.Fatal(err)
	}

	expectGroupDefault(t, service, "jobs", Setting{Keyword: "IdentityFile", Values: []string{"~/.ssh/keys/jobs/id_work"}})
	expectGroupDefault(t, service, "jobs", Setting{Keyword: "CertificateFile", Values: []string{"~/.ssh/keys/jobs/id_work.pub"}})
	expectGroupDefault(t, service, "archive", Setting{Keyword: "IdentityFile", Values: []string{"%d/.ssh/keys/jobs/id_work"}})
	expectGroupDefault(t, service, "lab", Setting{Keyword: "IdentityFile", Values: []string{"~/.ssh/keys/workshop/id_work"}})
	compiled := readFile(t, workspace, DefaultGroupsFile)
	if !strings.Contains(compiled, "Host lon-1\n\tIdentityFile ~/.ssh/keys/jobs/id_work\n") {
		t.Errorf("the members do not get the moved key:\n%s", compiled)
	}
}

func TestDeletingAChildGroupKeepsItsParentsDefaultKeyPointingAtTheMovedKey(t *testing.T) {
	service, workspace := newTestService(t)
	writeGroupFile(t, workspace, "work", "mirage.conf", "Host mirage\n\tHostName 203.0.113.20\n")
	writeKeyPair(t, workspace, "keys/work/eu/id_eu")
	saveGroups(t, service,
		GroupMetadata{Name: "work", Settings: []Setting{{Keyword: "IdentityFile", Values: []string{"~/.ssh/keys/work/eu/id_eu"}}}},
		GroupMetadata{Name: "work/eu"},
	)

	if _, err := service.DeleteGroup(keyInventory(t, workspace), GroupDeleteRequest{Name: "work/eu", Destination: "work"}); err != nil {
		t.Fatal(err)
	}

	expectGroupDefault(t, service, "work", Setting{Keyword: "IdentityFile", Values: []string{"~/.ssh/keys/work/id_eu"}})
	if compiled := readFile(t, workspace, DefaultGroupsFile); !strings.Contains(compiled, "Host mirage\n\tIdentityFile ~/.ssh/keys/work/id_eu\n") {
		t.Errorf("the members do not get the moved key:\n%s", compiled)
	}
}

func TestRenamingAKeyKeepsTheGroupDefaultsPointingAtIt(t *testing.T) {
	service, workspace := newTestService(t)
	writeGroupFile(t, workspace, "work", "mirage.conf", "Host mirage\n\tHostName 203.0.113.20\n")
	writeKeyPair(t, workspace, "id_work")
	saveGroups(t, service,
		GroupMetadata{Name: "work", Settings: []Setting{{Keyword: "IdentityFile", Values: []string{"~/.ssh/id_work"}}}},
		GroupMetadata{Name: "archive", Settings: []Setting{{Keyword: "IdentityFile", Values: []string{"~/.ssh/id_work"}}}},
	)

	if _, err := service.RelocateKey(keyInventory(t, workspace), KeyRelocateRequest{
		KeyID: keys.ItemID("id_work"), NewName: stringPointer("id_build"),
	}); err != nil {
		t.Fatal(err)
	}

	for _, group := range []string{"work", "archive"} {
		expectGroupDefault(t, service, group, Setting{Keyword: "IdentityFile", Values: []string{"~/.ssh/id_build"}})
	}
	if compiled := readFile(t, workspace, DefaultGroupsFile); !strings.Contains(compiled, "Host mirage\n\tIdentityFile ~/.ssh/id_build\n") {
		t.Errorf("the members do not get the renamed key:\n%s", compiled)
	}
	expectGroupsFileAfterTheNextSave(t, service, workspace, "work", "IdentityFile ~/.ssh/id_build")
}

func TestRenamingAKeyNoGroupDefaultNamesLeavesTheMetadataFileAlone(t *testing.T) {
	service, workspace := newTestService(t)
	writeKeyPair(t, workspace, "id_work")
	metadata := NewMetadata()
	metadata.Groups = []GroupMetadata{{Name: "work", Settings: []Setting{{Keyword: "IdentityFile", Values: []string{"~/.ssh/id_other"}}}}}
	// 末尾に空行を足す。同じ内容を書き直しただけでも、ファイルの中身が変わって気づける。
	stored := append(writeServiceMetadata(t, service, workspace, metadata), '\n')
	acltest.WritePrivateFile(t, service.metadata.Path(), stored)

	if _, err := service.RelocateKey(keyInventory(t, workspace), KeyRelocateRequest{
		KeyID: keys.ItemID("id_work"), NewName: stringPointer("id_build"),
	}); err != nil {
		t.Fatal(err)
	}

	if got := readFile(t, workspace, "sshc/metadata.json"); got != string(stored) {
		t.Errorf("metadata.json was rewritten:\n%q\nwant\n%q", got, stored)
	}
}

func TestRenamingAConnectionRenamesTheGroupDefaultJumpThatNamesIt(t *testing.T) {
	for _, test := range []struct {
		name, path, alias string
	}{
		{name: "the jump host is outside the group", path: "config", alias: "bastion"},
		{name: "the jump host is a member of the group", path: "connections/work/pelican.conf", alias: "pelican"},
	} {
		t.Run(test.name, func(t *testing.T) {
			service, workspace := newTestService(t)
			writeGroupFile(t, workspace, "work", "pelican.conf", "Host pelican\n\tHostName 203.0.113.20\n\tProxyJump none\n")
			saveGroups(t, service,
				GroupMetadata{Name: "work", Settings: []Setting{{Keyword: "ProxyJump", Values: []string{"ops@" + test.alias}}}},
				GroupMetadata{Name: "archive", Settings: []Setting{{Keyword: "ProxyJump", Values: []string{"dunlin"}}}},
			)

			if _, err := service.Save(EditRequest{
				Kind: EditRename, Path: test.path, Base: readFile(t, workspace, test.path), Alias: test.alias, NewAlias: "gateway",
			}); err != nil {
				t.Fatal(err)
			}

			expectGroupDefault(t, service, "work", Setting{Keyword: "ProxyJump", Values: []string{"ops@gateway"}})
			expectGroupDefault(t, service, "archive", Setting{Keyword: "ProxyJump", Values: []string{"dunlin"}})
			if compiled := readFile(t, workspace, DefaultGroupsFile); !strings.Contains(compiled, "\tProxyJump ops@gateway\n") {
				t.Errorf("the members do not go through the renamed connection:\n%s", compiled)
			}
			expectGroupsFileAfterTheNextSave(t, service, workspace, "work", "ProxyJump ops@gateway")
		})
	}
}
