package application

import (
	"path/filepath"
	"testing"

	"sshc/internal/platform/windowsacl/acltest"
	"sshc/internal/storage"
)

// serviceWithVPN は、config が contents で、aliases がどれも VPN プロファイル lab を通るサービスを作る。
func serviceWithVPN(t *testing.T, contents string, aliases ...string) (*Service, *storage.Workspace) {
	t.Helper()
	service, workspace := newTestService(t)
	acltest.WritePrivateFile(t, filepath.Join(workspace.Root(), "config"), []byte(contents))
	metadata := loadMetadata(t, service)
	metadata.VPNProfiles = []VPNProfile{labProfile()}
	for _, alias := range aliases {
		metadata.Hosts = append(metadata.Hosts, HostMetadata{Identity: HostIdentity{Path: "config", Alias: alias}, VPN: "lab"})
	}
	seedMetadata(t, service, metadata)
	return service, workspace
}

func saveConfig(t *testing.T, service *Service, request EditRequest) SaveResult {
	t.Helper()
	request.Path = "config"
	request.Base = readFile(t, service.workspace, "config")
	result, err := service.Save(request)
	if err != nil {
		t.Fatalf("Save(%s) = %v", request.Kind, err)
	}
	return result
}

// requireVPNs は、接続名ごとの VPN プロファイルが want のとおりかを確かめる。空は、VPN を通らないことを表す。
func requireVPNs(t *testing.T, service *Service, want map[string]string) {
	t.Helper()
	for alias, profile := range want {
		got, err := service.ConnectionVPN(alias)
		if err != nil {
			t.Fatalf("ConnectionVPN(%s) = %v", alias, err)
		}
		if got != profile {
			t.Errorf("the VPN of %s = %q, want %q", alias, got, profile)
		}
	}
}

const (
	r100Block   = "Host r100\n\tHostName 192.0.2.1\n"
	mirageBlock = "Host mirage\n\tHostName 192.0.2.2\n"
)

func Test前の同じ名前の接続先の設定は新しくその名前になった接続先に付かない(t *testing.T) {
	giveTheNameToAnotherConnection := map[string]func(t *testing.T, service *Service){
		"作成": func(t *testing.T, service *Service) {
			_, err := service.CreateConnection(keyInventory(t, service.workspace), CreateConnectionRequest{
				Alias: "r100", HostName: "192.0.2.9", Authentication: CreateAuthentication{Kind: CreateAuthenticationAskOnConnect},
			})
			if err != nil {
				t.Fatalf("CreateConnection = %v", err)
			}
		},
		"名前の変更": func(t *testing.T, service *Service) {
			saveConfig(t, service, EditRequest{Kind: EditRename, Alias: "mirage", NewAlias: "r100"})
		},
		"複製": func(t *testing.T, service *Service) {
			saveConfig(t, service, EditRequest{Kind: EditDuplicate, Alias: "mirage", NewAlias: "r100"})
		},
	}
	for name, give := range giveTheNameToAnotherConnection {
		t.Run(name, func(t *testing.T) {
			service, _ := serviceWithVPN(t, r100Block+"\n"+mirageBlock, "r100")
			requireVPNs(t, service, map[string]string{"r100": "lab"})
			// ファイルの編集で接続先を消すと、その設定は orphan として残る。
			saveConfig(t, service, EditRequest{Kind: EditFileRaw, Raw: mirageBlock})

			give(t, service)

			requireVPNs(t, service, map[string]string{"r100": ""})
			assertNoNotice(t, service, NoticeOrphanMetadata)
		})
	}
}

func Test移した接続先に行き先に残っていた設定は付かない(t *testing.T) {
	contents := "Host r100\n\tHostName 192.0.2.1\n"
	leftover := func(path string) HostMetadata {
		return HostMetadata{Identity: HostIdentity{Path: path, Alias: "r100"}, VPN: "lab"}
	}
	moves := map[string]struct {
		leftoverPath string
		move         func(t *testing.T, service *Service, path string)
	}{
		"別のグループへ移す": {
			leftoverPath: GroupDirectory("office") + "/hosts.conf",
			move: func(t *testing.T, service *Service, path string) {
				if _, err := service.Save(EditRequest{Kind: EditMove, Path: path, Base: contents, Alias: "r100", DestinationGroup: "office"}); err != nil {
					t.Fatalf("Save = %v", err)
				}
			},
		},
		"ファイルの名前を変える": {
			leftoverPath: "conf.d/20-r100.conf",
			move: func(t *testing.T, service *Service, path string) {
				if _, err := service.Save(EditRequest{Kind: EditFileRename, Path: path, Base: contents, DestinationPath: "conf.d/20-r100.conf"}); err != nil {
					t.Fatalf("Save = %v", err)
				}
			},
		},
		"グループの名前を変える": {
			leftoverPath: GroupDirectory("pelican") + "/hosts.conf",
			move: func(t *testing.T, service *Service, _ string) {
				if _, err := service.RenameGroup(keyInventory(t, service.workspace), GroupRenameRequest{From: "lab", To: "pelican"}); err != nil {
					t.Fatalf("RenameGroup = %v", err)
				}
			},
		},
	}
	for name, test := range moves {
		t.Run(name, func(t *testing.T) {
			service, workspace := newTestService(t)
			declareGroup(t, service, "lab", "office")
			path := writeGroupFile(t, workspace, "lab", "hosts.conf", contents)
			metadata := loadMetadata(t, service)
			metadata.VPNProfiles = []VPNProfile{labProfile()}
			metadata.Hosts = []HostMetadata{leftover(test.leftoverPath)}
			seedMetadata(t, service, metadata)
			requireVPNs(t, service, map[string]string{"r100": ""})

			test.move(t, service, path)

			requireVPNs(t, service, map[string]string{"r100": ""})
		})
	}
}

func Test同じ名前のブロックが残る接続先を消しても残った接続先のVPNは外れない(t *testing.T) {
	tests := map[string]struct {
		contents string
		deleted  string
	}{
		"別名として並ぶブロックを消す":  {contents: r100Block + "\nHost mirage r100\n\tUser ops\n", deleted: "mirage"},
		"同じ名前のブロックの片方を消す": {contents: r100Block + "\nHost r100\n\tUser ops\n", deleted: "r100"},
	}
	for name, test := range tests {
		t.Run(name, func(t *testing.T) {
			service, _ := serviceWithVPN(t, test.contents, "r100", "mirage")

			saveConfig(t, service, EditRequest{
				Kind:  EditDeleteHosts,
				Hosts: []HostIdentity{{Path: "config", Alias: test.deleted}},
				Bases: []FileBase{{Path: "config", Base: test.contents}},
			})

			requireVPNs(t, service, map[string]string{"r100": "lab"})
		})
	}
}

func Test接続先を消すとほかのブロックの別名に名前が残っていてもその設定は消える(t *testing.T) {
	contents := r100Block + "\nHost mirage r100\n\tHostName 192.0.2.2\n"
	service, _ := serviceWithVPN(t, contents, "r100")

	saveConfig(t, service, EditRequest{
		Kind:  EditDeleteHosts,
		Hosts: []HostIdentity{{Path: "config", Alias: "r100"}},
		Bases: []FileBase{{Path: "config", Base: contents}},
	})

	if left := loadMetadata(t, service).Hosts; len(left) != 0 {
		t.Errorf("metadata hosts = %#v, want none", left)
	}
	assertNoNotice(t, service, NoticeOrphanMetadata)
}

func TestHistoryから戻してもあとでほかの接続先から外したVPNは戻らない(t *testing.T) {
	contents := r100Block + "\n" + mirageBlock
	service, _ := serviceWithVPN(t, contents, "r100", "mirage")
	deleted := saveConfig(t, service, EditRequest{
		Kind:  EditDeleteHosts,
		Hosts: []HostIdentity{{Path: "config", Alias: "mirage"}},
		Bases: []FileBase{{Path: "config", Base: contents}},
	})
	withVPN := loadMetadata(t, service).Hosts[0]
	if _, err := service.Save(EditRequest{
		Kind: EditMetadata, Path: "config", Alias: "r100",
		HostMetadataBase: &withVPN, HostMetadata: &HostMetadata{Identity: withVPN.Identity},
	}); err != nil {
		t.Fatalf("Save(metadata) = %v", err)
	}
	requireVPNs(t, service, map[string]string{"r100": ""})

	if _, err := service.Restore(RestoreRequest{TransactionID: deleted.TransactionID, Path: "config"}); err != nil {
		t.Fatalf("Restore = %v", err)
	}

	requireVPNs(t, service, map[string]string{"r100": "", "mirage": "lab"})
}
