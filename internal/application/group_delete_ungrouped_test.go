package application

import (
	"errors"
	"slices"
	"strings"
	"testing"
)

// deleteGroupToUngrouped は、グループを消し、中の接続先を「グループなし」へ移す。
func deleteGroupToUngrouped(t *testing.T, service *Service, name string) SaveResult {
	t.Helper()
	deleted, err := service.DeleteGroup(keyInventory(t, service.workspace), GroupDeleteRequest{Name: name, Destination: ""})
	if err != nil {
		t.Fatalf("DeleteGroup(%s) = %v", name, err)
	}
	return deleted
}

// ungroupedAliases は、一覧がグループなしとして見せる接続名である。
func ungroupedAliases(t *testing.T, service *Service) []string {
	t.Helper()
	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	var aliases []string
	for _, host := range overview.Hosts {
		if host.Group == "" {
			aliases = append(aliases, host.Identity.Alias)
		}
	}
	return aliases
}

func TestDeleteGroupグループなしを選ぶと接続先が一覧に残る(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab", "lab/rack")
	writeGroupFile(t, workspace, "lab", "config.conf", "Host r100\n\tHostName 203.0.113.20\n")
	// 同じ名前のファイルが下のグループにあっても、どちらの接続先も失わない。
	writeGroupFile(t, workspace, "lab/rack", "config.conf", "# 棚の上\nHost pelican\n\tHostName 203.0.113.21\n")

	deleteGroupToUngrouped(t, service, "lab")

	aliases := ungroupedAliases(t, service)
	for _, alias := range []string{"bastion", "r100", "pelican"} {
		if !slices.Contains(aliases, alias) {
			t.Errorf("ungrouped connections = %v, want %s among them", aliases, alias)
		}
	}
	if entry := readFile(t, workspace, "config"); !strings.Contains(entry, "# 棚の上\nHost pelican\n") {
		t.Errorf("the connection lost its comment:\n%s", entry)
	}
	assertFileGone(t, workspace, "connections/lab")
	assertFileGone(t, workspace, "connections/config.conf")
	assertNoNotice(t, service, NoticeGroupFileUnreached)
}

func TestDeleteGroupグループなしへ移した接続先はsshc固有の設定を引き継ぐ(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab")
	path := writeGroupFile(t, workspace, "lab", "r100.conf", "Host r100\n\tHostName 203.0.113.20\n")
	metadata := loadMetadata(t, service)
	metadata.Hosts = append(metadata.Hosts,
		HostMetadata{Identity: HostIdentity{Path: path, Alias: "r100"}, Tags: []string{"rack"}},
		// 前に config にあった同じ名前の接続先の設定は、運ぶ接続先のものではない。
		HostMetadata{Identity: HostIdentity{Path: entryFileName, Alias: "r100"}, Tags: []string{"old"}},
	)
	writeServiceMetadata(t, service, workspace, metadata)

	deleteGroupToUngrouped(t, service, "lab")

	hosts := loadMetadata(t, service).Hosts
	if len(hosts) != 1 || hosts[0].Identity != (HostIdentity{Path: entryFileName, Alias: "r100"}) || !slices.Equal(hosts[0].Tags, []string{"rack"}) {
		t.Errorf("host settings = %+v, want the tag of r100 at its new place only", hosts)
	}
}

func TestDeleteGroupグループなしへ移しても接続先の最終的な値は変わらない(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab")
	writeGroupFile(t, workspace, "lab", "r100.conf", "Host r100\n\tHostName 203.0.113.20\n\tServerAliveInterval 5\n")
	before, err := service.ResolveConnection("r100")
	if err != nil {
		t.Fatal(err)
	}
	if got := before.First("serveraliveinterval"); got != "5" {
		t.Fatalf("ServerAliveInterval before the deletion = %q, want the connection's own 5", got)
	}

	deleteGroupToUngrouped(t, service, "lab")

	after, err := service.ResolveConnection("r100")
	if err != nil {
		t.Fatal(err)
	}
	for _, keyword := range []string{"hostname", "serveraliveinterval"} {
		if after.First(keyword) != before.First(keyword) {
			t.Errorf("%s = %q, want %q as before", keyword, after.First(keyword), before.First(keyword))
		}
	}
}

func TestDeleteGroup生成領域の下に全体の設定があっても移した接続先の値が優先される(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab")
	writeGroupFile(t, workspace, "lab", "r100.conf", "Host r100\n\tHostName 203.0.113.20\n\tServerAliveInterval 5\n")
	entry := readFile(t, workspace, entryFileName)
	withSetting := strings.Replace(entry, RegionEndMarker+"\n", RegionEndMarker+"\n\n# どの接続先にも使う\nServerAliveInterval 60\n", 1)
	if _, err := service.Save(EditRequest{Kind: EditFileRaw, Path: entryFileName, Base: entry, Raw: withSetting}); err != nil {
		t.Fatal(err)
	}

	deleteGroupToUngrouped(t, service, "lab")

	for alias, want := range map[string]string{"r100": "5", "bastion": "60"} {
		values, err := service.ResolveConnection(alias)
		if err != nil {
			t.Fatal(err)
		}
		if got := values.First("serveraliveinterval"); got != want {
			t.Errorf("ServerAliveInterval of %s = %q, want %s as before:\n%s", alias, got, want, readFile(t, workspace, entryFileName))
		}
	}
}

func TestDeleteGroupグループの全部の接続先に効いていた設定はグループなしへ移しても効く(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab")
	writeGroupFile(t, workspace, "lab", "10-r100.conf", "Host r100\n\tHostName 203.0.113.20\n")
	writeGroupFile(t, workspace, "lab", "20-pelican.conf", "Compression yes\n\nHost pelican\n\tHostName 203.0.113.21\n")

	deleteGroupToUngrouped(t, service, "lab")

	for _, alias := range []string{"r100", "pelican", "bastion"} {
		values, err := service.ResolveConnection(alias)
		if err != nil {
			t.Fatal(err)
		}
		if got := values.First("compression"); got != "yes" {
			t.Errorf("Compression of %s = %q, want yes as before:\n%s", alias, got, readFile(t, workspace, entryFileName))
		}
	}
}

func TestDeleteGroup接続先ではないファイルはconfigに混ぜずに残す(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab")
	const note = "棚の鍵は受付にある\n"
	writeGroupFile(t, workspace, "lab", "README.txt", note)

	deleteGroupToUngrouped(t, service, "lab")

	if got := readFile(t, workspace, "connections/README.txt"); got != note {
		t.Errorf("connections/README.txt = %q, want the note as it was", got)
	}
	if entry := readFile(t, workspace, entryFileName); strings.Contains(entry, note) {
		t.Errorf("the note was written into config:\n%s", entry)
	}
}

func TestDeleteGroupグループなしへ移すとconfigとグループの接続先が新しい鍵の場所を指す(t *testing.T) {
	service, workspace := groupKeyInsideGroupFixture(t)
	useWorkKeyFromEntryFile(t, service)

	deleteGroupToUngrouped(t, service, "work")

	moved := readFile(t, workspace, "config")
	if strings.Contains(moved, "keys/work/id_work") {
		t.Errorf("a connection still names the old key path:\n%s", moved)
	}
	if got := strings.Count(moved, "IdentityFile ~/.ssh/keys/id_work\n"); got != 2 {
		t.Errorf("%d connections name the new key path, want bastion and web-1:\n%s", got, moved)
	}
}

func TestDeleteGroupグループなしに同じ名前の接続先があると名前を添えて断り何も変えない(t *testing.T) {
	const inLab = "Host bastion\n\tHostName 203.0.113.99\n"
	cases := map[string]struct {
		groups map[string]string
		alias  string
	}{
		"configに同じ名前がある":    {groups: map[string]string{"lab": inLab}, alias: "bastion"},
		"消す2つのグループに同じ名前がある": {groups: map[string]string{"lab": "Host r100\n", "lab/rack": "Host r100\n"}, alias: "r100"},
	}
	for name, test := range cases {
		t.Run(name, func(t *testing.T) {
			service, workspace := newTestService(t)
			declareGroup(t, service, "lab", "lab/rack")
			for group, contents := range test.groups {
				writeGroupFile(t, workspace, group, "hosts.conf", contents)
			}
			before := savedFiles(t, workspace)

			_, err := service.DeleteGroup(keyInventory(t, workspace), GroupDeleteRequest{Name: "lab", Destination: ""})

			var collision *UngroupedAliasCollisionError
			if !errors.As(err, &collision) || collision.Alias != test.alias {
				t.Fatalf("DeleteGroup = %v, want a collision naming %s", err, test.alias)
			}
			requireSameFiles(t, savedFiles(t, workspace), before)
		})
	}
}

func TestDeleteGroupグループなしへの削除は取り消すと元のファイルに戻る(t *testing.T) {
	service, workspace := groupKeyInsideGroupFixture(t)
	before := savedFiles(t, workspace)

	deleted := deleteGroupToUngrouped(t, service, "work")

	if _, err := service.UndoChange(deleted.TransactionID); err != nil {
		t.Fatalf("UndoChange = %v", err)
	}
	requireSameFiles(t, savedFiles(t, workspace), before)
}

func TestDeleteGroupグループなしへの削除はHistoryから2つのファイルを復元するとグループに戻る(t *testing.T) {
	const path = "connections/lab/r100.conf"
	orders := map[string][]string{
		"接続先のファイルを先に": {path, entryFileName},
		"configを先に":   {entryFileName, path},
	}
	for name, order := range orders {
		t.Run(name, func(t *testing.T) {
			service, workspace := newTestService(t)
			declareGroup(t, service, "lab")
			writeGroupFile(t, workspace, "lab", "r100.conf", "Host r100\n\tHostName 203.0.113.20\n")
			entry := readFile(t, workspace, entryFileName)
			deleted := deleteGroupToUngrouped(t, service, "lab")

			for _, restored := range order {
				if _, err := service.Restore(RestoreRequest{TransactionID: deleted.TransactionID, Path: restored}); err != nil {
					t.Fatalf("Restore(%s) = %v", restored, err)
				}
			}

			if got := readFile(t, workspace, entryFileName); got != entry {
				t.Errorf("config after the restores = %q, want %q", got, entry)
			}
			overview, err := service.Overview()
			if err != nil {
				t.Fatal(err)
			}
			for _, host := range overview.Hosts {
				if host.Identity == (HostIdentity{Path: path, Alias: "r100"}) && host.Group == "lab" {
					return
				}
			}
			t.Errorf("connections = %+v, want r100 back in lab", overview.Hosts)
		})
	}
}

func TestDeleteGroup生成領域の下のユーザーのIncludeは条件付きにならない(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "lab")
	writeGroupFile(t, workspace, "lab", "r100.conf", "Host r100\n\tHostName 203.0.113.20\n")
	entry := readFile(t, workspace, entryFileName)
	const include = "Include conf.d/*.conf\n"
	below := strings.Replace(strings.Replace(entry, include, "", 1), RegionEndMarker+"\n", RegionEndMarker+"\n"+include, 1)
	if _, err := service.Save(EditRequest{Kind: EditFileRaw, Path: entryFileName, Base: entry, Raw: below}); err != nil {
		t.Fatal(err)
	}

	deleteGroupToUngrouped(t, service, "lab")

	after := readFile(t, workspace, entryFileName)
	if strings.Index(after, include) > strings.Index(after, "Host r100") {
		t.Errorf("the user's Include ended up inside the block of r100:\n%s", after)
	}
	if aliases := ungroupedAliases(t, service); !slices.Contains(aliases, "nas") || !slices.Contains(aliases, "r100") {
		t.Errorf("ungrouped connections = %v, want nas and r100", aliases)
	}
}
