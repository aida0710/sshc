package application

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// effectiveValue は、保存したあとのディスクの設定で alias が keyword に持つ値を返す。
func effectiveValue(t *testing.T, service *Service, alias, keyword string) string {
	t.Helper()
	graph, err := service.resolve()
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range ComputeEffective(graph, service.workspace.Root(), alias, service.localFacts()).Entries {
		if strings.EqualFold(entry.Keyword, keyword) {
			return strings.Join(entry.Values, " ")
		}
	}
	return ""
}

// previewAliasesWith は、プレビューの実効値の差分のうち、keyword が変わる接続名を差分の順に返す。
func previewAliasesWith(preview SavePreview, keyword string) []string {
	var aliases []string
	for _, diff := range preview.Effective {
		for _, change := range diff.Changes {
			if change.Keyword == keyword {
				aliases = append(aliases, diff.Alias)
				break
			}
		}
	}
	return aliases
}

func previewAliases(preview SavePreview) []string {
	aliases := make([]string, 0, len(preview.Effective))
	for _, diff := range preview.Effective {
		aliases = append(aliases, diff.Alias)
	}
	return aliases
}

func writeConfig(t *testing.T, service *Service, contents string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(service.workspace.Root(), "config"), []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
}

func saveGroupWithPort(t *testing.T, service *Service, port string) {
	t.Helper()
	groups := []GroupMetadata{{Name: "work", Settings: []Setting{{Keyword: "Port", Values: []string{port}}}}}
	if _, err := service.Save(EditRequest{Kind: EditGroups, GroupsBase: loadMetadata(t, service).Groups, Groups: groups}); err != nil {
		t.Fatal(err)
	}
}

func TestGroupSettingsApplyToEveryAliasOfAMovedBlock(t *testing.T) {
	service, workspace := newTestService(t)
	writeConfig(t, service, "Include conf.d/*.conf\n\nHost r100 mirage\n\tUser ops\n")
	saveGroupWithPort(t, service, "2222")

	if _, err := service.Save(EditRequest{
		Kind: EditMove, Path: "config", Base: readFile(t, workspace, "config"), Alias: "r100", DestinationGroup: "work",
	}); err != nil {
		t.Fatal(err)
	}

	for _, alias := range []string{"r100", "mirage"} {
		if got := effectiveValue(t, service, alias, "Port"); got != "2222" {
			t.Errorf("Port of %s after moving into the group = %q, want 2222 from the group", alias, got)
		}
	}
}

func TestGroupSettingsListAnAliasDeclaredTwiceOnce(t *testing.T) {
	service, workspace := newTestService(t)
	writeConfig(t, service, "Include conf.d/*.conf\n\nHost r100 r100\n\tUser ops\n")
	saveGroupWithPort(t, service, "2222")

	if _, err := service.Save(EditRequest{
		Kind: EditMove, Path: "config", Base: readFile(t, workspace, "config"), Alias: "r100", DestinationGroup: "work",
	}); err != nil {
		t.Fatal(err)
	}

	groupsFile := readFile(t, workspace, loadMetadata(t, service).GroupsPath())
	if !strings.Contains(groupsFile, "Host r100\n") {
		t.Fatalf("groups file =\n%s\nwant a Host line that names r100 once", groupsFile)
	}
}

func TestGroupEditPreviewComparesEveryAliasOfAMemberBlock(t *testing.T) {
	service, workspace := newTestService(t)
	writeConfig(t, service, "Include conf.d/*.conf\n\nHost r100 mirage\n\tUser ops\n")
	saveGroupWithPort(t, service, "2222")
	if _, err := service.Save(EditRequest{
		Kind: EditMove, Path: "config", Base: readFile(t, workspace, "config"), Alias: "r100", DestinationGroup: "work",
	}); err != nil {
		t.Fatal(err)
	}

	groups := []GroupMetadata{{Name: "work", Settings: []Setting{{Keyword: "Port", Values: []string{"2200"}}}}}
	preview, err := service.Preview(EditRequest{Kind: EditGroups, GroupsBase: loadMetadata(t, service).Groups, Groups: groups})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := previewAliasesWith(preview, "Port"), []string{"r100", "mirage"}; !slices.Equal(got, want) {
		t.Fatalf("aliases whose Port changes in the preview = %v, want %v", got, want)
	}
}

func TestMoveHostsPreviewShowsTheFinalValuesOfEveryMovedAlias(t *testing.T) {
	service, workspace := newTestService(t)
	writeConfig(t, service, "Include conf.d/*.conf\n\nHost r100 mirage\n\tUser ops\n\nHost pelican\n\tUser ops\n")
	saveGroupWithPort(t, service, "2222")
	hosts := []HostIdentity{{Path: "config", Alias: "r100"}, {Path: "config", Alias: "pelican"}}

	preview, err := service.Preview(EditRequest{
		Kind: EditMoveHosts, DestinationGroup: "work", Hosts: hosts, Bases: fileBases(t, workspace, hosts),
	})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := previewAliasesWith(preview, "Port"), []string{"r100", "mirage", "pelican"}; !slices.Equal(got, want) {
		t.Fatalf("aliases whose Port changes in the preview = %v, want %v", got, want)
	}
}

func TestDeleteHostsPreviewShowsTheValuesEveryDeletedAliasLoses(t *testing.T) {
	service, workspace := newTestService(t)
	writeConfig(t, service, "Include conf.d/*.conf\n\nHost r100 mirage\n\tUser ops\n\nHost pelican\n\tUser ops\n")
	hosts := []HostIdentity{{Path: "config", Alias: "r100"}, {Path: "config", Alias: "pelican"}}

	preview, err := service.Preview(EditRequest{Kind: EditDeleteHosts, Hosts: hosts, Bases: fileBases(t, workspace, hosts)})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := previewAliasesWith(preview, "User"), []string{"r100", "mirage", "pelican"}; !slices.Equal(got, want) {
		t.Fatalf("aliases whose User changes in the preview = %v, want %v", got, want)
	}
}

func TestEditingABlockPreviewsEveryAliasItDeclares(t *testing.T) {
	const config = "Host r100 mirage\n\tUser ops\n"
	for name, request := range map[string]EditRequest{
		"host fields": {
			Kind: EditHostFields, Path: "config", Base: config, Alias: "r100",
			Fields: []FieldEdit{{Action: ActionSet, Line: 2, Values: []string{"deploy"}}},
		},
		"block raw": {
			Kind: EditBlockRaw, Path: "config", Base: config, Alias: "r100", Raw: "Host r100 mirage\n\tUser deploy\n",
		},
	} {
		t.Run(name, func(t *testing.T) {
			service, _ := newTestService(t)
			writeConfig(t, service, config)

			preview, err := service.Preview(request)
			if err != nil {
				t.Fatal(err)
			}
			if got, want := previewAliasesWith(preview, "User"), []string{"r100", "mirage"}; !slices.Equal(got, want) {
				t.Fatalf("aliases whose User changes in the preview = %v, want %v", got, want)
			}
		})
	}
}

func TestBlockRawPreviewShowsAnAliasTheEditRemoves(t *testing.T) {
	const config = "Host r100 mirage\n\tUser ops\n"
	service, _ := newTestService(t)
	writeConfig(t, service, config)

	preview, err := service.Preview(EditRequest{
		Kind: EditBlockRaw, Path: "config", Base: config, Alias: "r100", Raw: "Host r100\n\tUser ops\n",
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, diff := range preview.Effective {
		if diff.Alias != "mirage" {
			continue
		}
		for _, change := range diff.Changes {
			if change.Keyword == "User" && len(change.After) == 0 {
				return
			}
		}
	}
	t.Fatalf("effective preview = %#v, want mirage to lose User", preview.Effective)
}

func TestMovePreviewListsAnAliasDeclaredTwiceOnce(t *testing.T) {
	service, workspace := newTestService(t)
	const config = "Include conf.d/*.conf\n\nHost r100 r100\n\tUser ops\n"
	writeConfig(t, service, config)

	preview, err := service.Preview(EditRequest{
		Kind: EditMove, Path: "config", Base: config, Alias: "r100",
		DestinationPath: "conf.d/10-home.conf", DestinationBase: readFile(t, workspace, "conf.d/10-home.conf"),
	})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := previewAliases(preview), []string{"r100"}; !slices.Equal(got, want) {
		t.Fatalf("aliases in the preview = %v, want %v", got, want)
	}
}

func TestUpdateConnectionPreviewsEveryAliasOfTheBlock(t *testing.T) {
	const before = "Host r100 mirage\n\tUser ops\n"
	harness := newConnectionUpdateHarness(t, before)

	result, err := harness.service.UpdateConnection(harness.inventory, UpdateConnectionRequest{
		Identity: HostIdentity{Path: "config", Alias: "r100"},
		Base:     before,
		User:     &ConnectionStringChange{Action: ConnectionChangeSet, Value: "deploy"},
		Password: unchangedPassword(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if got, want := previewAliasesWith(result.Preview, "User"), []string{"r100", "mirage"}; !slices.Equal(got, want) {
		t.Fatalf("aliases whose User changes in the preview = %v, want %v", got, want)
	}
}
