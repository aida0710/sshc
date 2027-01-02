package application

import (
	"bytes"
	"crypto/rand"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"sshc/internal/effective"
	"sshc/internal/platform/windowsacl/acltest"
	"sshc/internal/secret"
	"sshc/internal/storage"
	"sshc/internal/terminal"
)

const serviceMainConfig = `# personal configuration
Include conf.d/*.conf

Host bastion
	HostName 203.0.113.10
	User ops
	Port 22

Host *
	ServerAliveInterval 30
`

func newTestService(t *testing.T) (*Service, *storage.Workspace) {
	t.Helper()
	workspace := newTestWorkspace(t)
	if err := workspace.EnsureDirectory(filepath.Join(workspace.Root(), "conf.d")); err != nil {
		t.Fatal(err)
	}
	files := map[string]string{
		"config":              serviceMainConfig,
		"conf.d/10-home.conf": "Host nas\n\tUser aida\t# personal\n",
	}
	for name, contents := range files {
		if err := os.WriteFile(filepath.Join(workspace.Root(), filepath.FromSlash(name)), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	// 変更の識別子は、時刻（ミリ秒）と乱数から作る。同じ値を返し続ける乱数を渡すと、同じミリ秒に続けて保存した2つの
	// 変更の識別子が重なる。
	manager := storage.NewManager(workspace, time.Now, rand.Reader)
	service := NewService(workspace, manager)
	// 本番と同じく Vault を渡す。Vault のファイルはまだ作らない。
	service.SetVault(secret.NewService(workspace, manager, time.Now))
	service.factsFor = factsWithoutGlobalKnownHosts
	return service, workspace
}

// factsWithoutGlobalKnownHosts は、テストを走らせるマシンの /etc/ssh の known_hosts を
// 読まない事実である。そこに何があるかで結果が変わらないようにする。
func factsWithoutGlobalKnownHosts(home string) effective.LocalFacts {
	facts := LocalFactsFor(home)
	facts.GlobalKnownHostsFiles = nil
	return facts
}

func writeGroupFile(t *testing.T, workspace *storage.Workspace, group, name, contents string) string {
	t.Helper()
	relative := GroupDirectory(group) + "/" + name
	absolute := filepath.Join(workspace.Root(), filepath.FromSlash(relative))
	if err := workspace.EnsureDirectory(filepath.Dir(absolute)); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(absolute, []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
	return relative
}

func readFile(t *testing.T, workspace *storage.Workspace, relative string) string {
	t.Helper()
	contents, err := os.ReadFile(filepath.Join(workspace.Root(), filepath.FromSlash(relative)))
	if err != nil {
		t.Fatal(err)
	}
	return string(contents)
}

func writeServiceMetadata(t *testing.T, service *Service, workspace *storage.Workspace, metadata Metadata) []byte {
	t.Helper()
	contents, err := EncodeMetadata(metadata)
	if err != nil {
		t.Fatal(err)
	}
	if err := workspace.EnsureDirectory(workspace.StateDir()); err != nil {
		t.Fatal(err)
	}
	acltest.WritePrivateFile(t, service.metadata.Path(), contents)
	return contents
}

func TestServiceTerminalLimitsFallBackToTheDefaults(t *testing.T) {
	service, workspace := newTestService(t)

	if limits := service.TerminalLimits(); limits != terminal.DefaultLimits() {
		t.Fatalf("limits with no metadata = %#v", limits)
	}

	stored := NewMetadata()
	stored.Presets[0].Terminal = &EmbeddedTerminal{MaxSessions: 8, ScrollbackBytes: 32768}
	writeServiceMetadata(t, service, workspace, stored)
	if limits := service.TerminalLimits(); limits.MaxSessions != 8 || limits.Scrollback != 32768 {
		t.Fatalf("stored limits = %#v", limits)
	}

	acltest.WritePrivateFile(t, service.metadata.Path(), []byte("{not json"))
	if limits := service.TerminalLimits(); limits != terminal.DefaultLimits() {
		t.Fatalf("limits with unreadable metadata = %#v", limits)
	}
}

func TestOverviewListsIncludeTreeHostsAndDiagnostics(t *testing.T) {
	service, _ := newTestService(t)

	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if overview.Entry.Path != "config" || len(overview.Files) != 2 {
		t.Fatalf("overview files = %#v", overview.Files)
	}
	if overview.Files[0].File.Path != "config" || len(overview.Files[0].Includes) != 1 {
		t.Fatalf("entry node = %#v", overview.Files[0])
	}
	if overview.Files[0].Includes[0].Matches[0].Path != "conf.d/10-home.conf" {
		t.Fatalf("include matches = %#v", overview.Files[0].Includes[0].Matches)
	}
	aliases := []string{}
	for _, host := range overview.Hosts {
		aliases = append(aliases, host.Identity.Alias)
	}
	if len(aliases) != 3 || aliases[0] != "nas" || aliases[1] != "bastion" || aliases[2] != "" {
		t.Fatalf("aliases = %#v", aliases)
	}
	if overview.Hosts[0].HostName != "nas" || overview.Hosts[0].User == "" || overview.Hosts[0].Port != "22" {
		t.Fatalf("resolved nas target = %#v", overview.Hosts[0])
	}
	if overview.Hosts[1].HostName != "203.0.113.10" || overview.Hosts[1].User != "ops" || overview.Hosts[1].Port != "22" {
		t.Fatalf("resolved bastion target = %#v", overview.Hosts[1])
	}
	if overview.Metadata.SchemaVersion != MetadataSchemaVersion {
		t.Fatalf("metadata = %#v", overview.Metadata)
	}
	if len(overview.Pending) != 0 {
		t.Fatalf("pending = %#v", overview.Pending)
	}
}

func TestSaveHostFieldsWritesOnlyTheEditedFile(t *testing.T) {
	service, workspace := newTestService(t)

	preview, err := service.Preview(EditRequest{
		Kind:   EditHostFields,
		Path:   "config",
		Base:   serviceMainConfig,
		Alias:  "bastion",
		Fields: []FieldEdit{{Action: ActionSet, Line: 7, Values: []string{"2222"}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(preview.Diffs) != 1 || preview.Diffs[0].Path != "config" {
		t.Fatalf("preview = %#v", preview)
	}
	changed := 0
	for _, line := range preview.Diffs[0].Lines {
		if line.Op != DiffContext {
			changed++
		}
	}
	if changed != 2 {
		t.Fatalf("preview changed %d lines, want one delete and one insert", changed)
	}
	if readFile(t, workspace, "config") != serviceMainConfig {
		t.Fatal("preview must not write to disk")
	}

	result, err := service.Save(EditRequest{
		Kind:   EditHostFields,
		Path:   "config",
		Base:   serviceMainConfig,
		Alias:  "bastion",
		Fields: []FieldEdit{{Action: ActionSet, Line: 7, Values: []string{"2222"}}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.TransactionID == "" || len(result.Written) != 1 || result.Written[0] != "config" {
		t.Fatalf("result = %#v", result)
	}
	want := bytes.Replace([]byte(serviceMainConfig), []byte("Port 22\n"), []byte("Port 2222\n"), 1)
	if readFile(t, workspace, "config") != string(want) {
		t.Fatalf("config = %q", readFile(t, workspace, "config"))
	}
	if readFile(t, workspace, "conf.d/10-home.conf") != "Host nas\n\tUser aida\t# personal\n" {
		t.Fatal("an unrelated file changed during the commit")
	}
}

func TestFieldEditLineNumbersAreOneBasedAcrossTheServiceBoundary(t *testing.T) {
	service, workspace := newTestService(t)

	detail, err := service.HostDetail("config", "bastion")
	if err != nil {
		t.Fatal(err)
	}
	var userField FormField
	for _, field := range detail.Form.Fields {
		if field.Keyword == "User" {
			userField = field
		}
	}
	if userField.Line != 6 {
		t.Fatalf("reported User line = %d, want the 1-based line 6", userField.Line)
	}

	if _, err := service.Save(EditRequest{
		Kind:   EditHostFields,
		Path:   "config",
		Base:   serviceMainConfig,
		Alias:  "bastion",
		Fields: []FieldEdit{{Action: ActionSet, Line: userField.Line, Values: []string{"root"}}},
	}); err != nil {
		t.Fatal(err)
	}
	want := strings.Replace(serviceMainConfig, "\tUser ops\n", "\tUser root\n", 1)
	if got := readFile(t, workspace, "config"); got != want {
		t.Fatalf("config = %q, want %q", got, want)
	}
}

func TestSave編集欄の文をそのまま保存してもファイルは変わらない(t *testing.T) {
	service, workspace := newTestService(t)
	const source = "# 踏み台\nHost bastion\n\tUser ops\n\n# 書斎のNAS\nHost nas-2\n\tUser aida\n\n# Host old\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "config"), []byte(source), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, alias := range []string{"bastion", "nas-2"} {
		detail, err := service.HostDetail("config", alias)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := service.Save(EditRequest{
			Kind: EditBlockRaw, Path: "config", Base: source, Alias: alias, Raw: detail.Form.Raw,
		}); err != nil {
			t.Fatal(err)
		}
		if got := readFile(t, workspace, "config"); got != source {
			t.Errorf("config after saving %s =\n%q\nwant\n%q", alias, got, source)
		}
	}
}

func TestSaveRejectsAStaleBaseWithAThreeWayReport(t *testing.T) {
	service, workspace := newTestService(t)
	externallyChanged := serviceMainConfig + "\nHost added-elsewhere\n\tUser other\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "config"), []byte(externallyChanged), 0o600); err != nil {
		t.Fatal(err)
	}

	_, err := service.Save(EditRequest{
		Kind:   EditHostFields,
		Path:   "config",
		Base:   serviceMainConfig,
		Alias:  "bastion",
		Fields: []FieldEdit{{Action: ActionSet, Line: 7, Values: []string{"2222"}}},
	})
	var conflict *ConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("error = %v, want *ConflictError", err)
	}
	if conflict.Report.Path != "config" || len(conflict.Report.ExternalChange) == 0 || len(conflict.Report.LocalChange) == 0 {
		t.Fatalf("report = %#v", conflict.Report)
	}
	if readFile(t, workspace, "config") != externallyChanged {
		t.Fatal("a conflicting save must not write")
	}
}

func TestSaveRejectsRawTextThatBreaksQuotingAndWritesNothing(t *testing.T) {
	service, workspace := newTestService(t)

	_, err := service.Save(EditRequest{
		Kind: EditFileRaw,
		Path: "conf.d/10-home.conf",
		Base: "Host nas\n\tUser aida\t# personal\n",
		Raw:  "Host nas\n\tUser \"unbalanced\n",
	})
	var syntax *SyntaxError
	if !errors.As(err, &syntax) {
		t.Fatalf("error = %v, want *SyntaxError", err)
	}
	if syntax.Path != "conf.d/10-home.conf" || syntax.Line != 2 || syntax.Column == 0 {
		t.Fatalf("syntax error = %#v", syntax)
	}
	if readFile(t, workspace, "conf.d/10-home.conf") != "Host nas\n\tUser aida\t# personal\n" {
		t.Fatal("a rejected raw save must not write")
	}
}

func TestSyncPullPreservesNonConfigurationFilesWithoutParsingThemAsSSHConfig(t *testing.T) {
	service, workspace := newTestService(t)
	path := filepath.Join(workspace.Root(), ".DS_Store")
	remote := []byte{0x00, 0xff, 0x22, 0x0a, 0x80, 0x01}

	_, err := service.manager.Commit(storage.Request{
		Operation: "sync.pull",
		Changes: []storage.Change{{
			Path: path, Contents: remote,
		}},
	})
	if err != nil {
		t.Fatalf("sync pull parsed a non-config file as SSH configuration: %v", err)
	}
	got, readErr := os.ReadFile(path)
	if readErr != nil {
		t.Fatal(readErr)
	}
	if !bytes.Equal(got, remote) {
		t.Fatalf("non-config file = %x, want %x", got, remote)
	}
}

func TestSaveRejectsAnEditThatIntroducesAnIncludeCycle(t *testing.T) {
	service, workspace := newTestService(t)

	_, err := service.Save(EditRequest{
		Kind: EditFileRaw,
		Path: "conf.d/10-home.conf",
		Base: "Host nas\n\tUser aida\t# personal\n",
		Raw:  "Include config\nHost nas\n\tUser aida\n",
	})
	var graphError *GraphError
	if !errors.As(err, &graphError) {
		t.Fatalf("error = %v, want *GraphError", err)
	}
	if len(graphError.Diagnostics) == 0 || graphError.Diagnostics[0].Severity != "error" {
		t.Fatalf("diagnostics = %#v", graphError.Diagnostics)
	}
	if readFile(t, workspace, "conf.d/10-home.conf") != "Host nas\n\tUser aida\t# personal\n" {
		t.Fatal("a rejected save must not write")
	}
}

func TestSaveIsBlockedOnlyByBreakageItIntroduces(t *testing.T) {
	service, workspace := newTestService(t)
	const broken = "Include config\nHost nas\n\tUser aida\n\tSendEnv \"broken\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "conf.d", "10-home.conf"), []byte(broken), 0o600); err != nil {
		t.Fatal(err)
	}

	if _, err := service.Save(EditRequest{
		Kind:   EditHostFields,
		Path:   "config",
		Base:   serviceMainConfig,
		Alias:  "bastion",
		Fields: []FieldEdit{{Action: ActionSet, Line: 7, Values: []string{"2022"}}},
	}); err != nil {
		t.Fatalf("pre-existing breakage blocked an unrelated save: %v", err)
	}
	if !strings.Contains(readFile(t, workspace, "config"), "\tPort 2022\n") {
		t.Fatalf("config = %q", readFile(t, workspace, "config"))
	}

	const keptBroken = "Include config\nHost nas\n\tUser root\n\tSendEnv \"broken\n"
	if _, err := service.Save(EditRequest{
		Kind: EditFileRaw,
		Path: "conf.d/10-home.conf",
		Base: broken,
		Raw:  keptBroken,
	}); err != nil {
		t.Fatalf("keeping a pre-existing unparsable line was refused: %v", err)
	}
	if readFile(t, workspace, "conf.d/10-home.conf") != keptBroken {
		t.Fatalf("conf.d/10-home.conf = %q", readFile(t, workspace, "conf.d/10-home.conf"))
	}

	_, err := service.Save(EditRequest{
		Kind: EditFileRaw,
		Path: "conf.d/10-home.conf",
		Base: keptBroken,
		Raw:  keptBroken + "\tSetEnv \"another\n",
	})
	var syntax *SyntaxError
	if !errors.As(err, &syntax) {
		t.Fatalf("error = %v, want *SyntaxError for the newly broken line", err)
	}
	if syntax.Line != 5 {
		t.Fatalf("syntax error = %#v, want the newly added line 5", syntax)
	}
	if readFile(t, workspace, "conf.d/10-home.conf") != keptBroken {
		t.Fatal("a rejected save must not write")
	}
}

func TestSaveGroupsWritesConfigurationAndMetadataInOneTransaction(t *testing.T) {
	service, workspace := newTestService(t)
	if err := os.Remove(filepath.Join(workspace.Root(), "conf.d", "10-home.conf")); err != nil {
		t.Fatal(err)
	}
	writeGroupFile(t, workspace, "home", "nas.conf", "Host nas\n\tUser aida\t# personal\n")
	metadata := NewMetadata()
	metadata.Groups = []GroupMetadata{{
		Name:     "home",
		Settings: []Setting{{Keyword: "Port", Values: []string{"2222"}}},
	}}

	preview, err := service.Preview(EditRequest{Kind: EditGroups, Groups: metadata.Groups})
	if err != nil {
		t.Fatal(err)
	}
	if len(preview.Diffs) != 3 {
		t.Fatalf("group preview diffs = %#v", preview.Diffs)
	}
	if len(preview.Effective) != 1 || preview.Effective[0].Alias != "nas" {
		t.Fatalf("effective preview = %#v", preview.Effective)
	}
	changed := map[string]string{}
	for _, change := range preview.Effective[0].Changes {
		changed[change.Keyword] = strings.Join(change.After, " ")
	}
	if changed["Port"] != "2222" || changed["User"] != "aida" {
		t.Fatalf("effective changes = %#v", preview.Effective[0].Changes)
	}

	if _, err := service.Save(EditRequest{Kind: EditGroups, Groups: metadata.Groups}); err != nil {
		t.Fatal(err)
	}
	groups := readFile(t, workspace, DefaultGroupsFile)
	if !bytes.Contains([]byte(groups), []byte("Host nas\n\tPort 2222\n")) {
		t.Fatalf("groups file = %q", groups)
	}
	entry := readFile(t, workspace, "config")
	for _, want := range []string{
		RegionStartMarker,
		"Include " + GroupIncludePattern("home") + "\n",
		"Include " + DefaultGroupsFile + "\n",
		RegionEndMarker,
	} {
		if !bytes.Contains([]byte(entry), []byte(want)) {
			t.Fatalf("entry config = %q, want it to contain %q", entry, want)
		}
	}
	stored, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(stored.Groups) != 1 || stored.Groups[0].Name != "home" {
		t.Fatalf("stored metadata = %#v", stored)
	}

	detail, err := service.HostDetail(GroupDirectory("home")+"/nas.conf", "nas")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, entry := range detail.Effective.Entries {
		if entry.Keyword == "Port" && entry.Values[0] == "2222" && entry.Source.Path == DefaultGroupsFile {
			found = true
		}
	}
	if !found {
		t.Fatalf("effective entries = %#v", detail.Effective.Entries)
	}
}

// グループの共通設定は、groups.sshc.conf にメンバーの alias を並べた Host 行として書かれる。
// その行は接続先ではないので、一覧にもう 1 件として出さず、alias の重複としても知らせない。
// メンバーは、その行の値を今までどおり受け取る。
func TestSavingGroupSettingsKeepsEachMemberAsOneConnection(t *testing.T) {
	service, workspace := newTestService(t)
	if err := os.Remove(filepath.Join(workspace.Root(), "conf.d", "10-home.conf")); err != nil {
		t.Fatal(err)
	}
	database := writeGroupFile(t, workspace, "production", "db.conf", "Host db-primary\n\tHostName 203.0.113.20\n")
	writeGroupFile(t, workspace, "production", "web.conf", "Host web-01\n\tHostName 203.0.113.30\n")
	settings := []Setting{
		{Keyword: "User", Values: []string{"ops"}},
		{Keyword: "ProxyJump", Values: []string{"bastion"}},
	}
	if _, err := service.Save(EditRequest{
		Kind: EditGroups, Groups: []GroupMetadata{{Name: "production", Settings: settings}},
	}); err != nil {
		t.Fatal(err)
	}
	// 2 回目の保存は、groups.sshc.conf が既にある状態でメンバーを数え直す。
	settings = append(settings, Setting{Keyword: "Port", Values: []string{"2222"}})
	if _, err := service.Save(EditRequest{
		Kind:       EditGroups,
		GroupsBase: loadMetadata(t, service).Groups,
		Groups:     []GroupMetadata{{Name: "production", Settings: settings}},
	}); err != nil {
		t.Fatal(err)
	}
	if groups := readFile(t, workspace, DefaultGroupsFile); !strings.Contains(groups, "Host db-primary web-01\n") {
		t.Fatalf("groups file = %q, want the members' Host line", groups)
	}

	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	listed := map[string]int{}
	for _, host := range overview.Hosts {
		listed[host.Identity.Alias]++
		if host.File.Path == DefaultGroupsFile {
			t.Errorf("the group settings file is listed as a connection: %#v", host)
		}
		if host.Identity.Alias == "db-primary" && host.User != "ops" {
			t.Errorf("db-primary user = %q, want ops from the group settings", host.User)
		}
	}
	if listed["db-primary"] != 1 || listed["web-01"] != 1 {
		t.Fatalf("listed connections = %v, want db-primary and web-01 once each", listed)
	}
	for _, notice := range overview.Notices {
		if notice.Code == NoticeDuplicateAlias {
			t.Errorf("overview notices = %#v, want no duplicate_alias", overview.Notices)
		}
	}

	detail, err := service.HostDetail(database, "db-primary")
	if err != nil {
		t.Fatal(err)
	}
	for _, notice := range detail.Effective.Notices {
		if notice.Code == NoticeDuplicateAlias {
			t.Errorf("effective notices = %#v, want no duplicate_alias", detail.Effective.Notices)
		}
	}
	inherited := map[string]string{}
	for _, entry := range detail.Effective.Entries {
		if entry.Source.Path == DefaultGroupsFile {
			inherited[entry.Keyword] = strings.Join(entry.Values, " ")
		}
	}
	if inherited["User"] != "ops" || inherited["ProxyJump"] != "bastion" || inherited["Port"] != "2222" {
		t.Fatalf("values from the group settings = %v", inherited)
	}
}

// ユーザーが groups.sshc.conf の Include をメンバーの Include より前へ移すと、OpenSSH は
// グループの共通設定の Host 行を先に読む。その行は alias の最初の宣言にも数えないので、
// メンバーのファイルの Host 行が 2 つ目の宣言として知らされることもない。
func TestGroupSettingsReadBeforeTheirMembersAreNotADuplicateAlias(t *testing.T) {
	service, workspace := newTestService(t)
	if err := os.Remove(filepath.Join(workspace.Root(), "conf.d", "10-home.conf")); err != nil {
		t.Fatal(err)
	}
	database := writeGroupFile(t, workspace, "production", "db.conf", "Host db-primary\n\tHostName 203.0.113.20\n")
	files := map[string]string{
		"config": RegionStartMarker + "\nInclude " + DefaultGroupsFile + "\nInclude " +
			GroupIncludePattern("production") + "\n" + RegionEndMarker + "\n",
		DefaultGroupsFile: "Host db-primary\n\tUser ops\n",
	}
	for name, contents := range files {
		if err := os.WriteFile(filepath.Join(workspace.Root(), name), []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	if len(overview.Hosts) != 1 || overview.Hosts[0].File.Path != database || overview.Hosts[0].Duplicate {
		t.Fatalf("listed connections = %#v, want db-primary once from its own file", overview.Hosts)
	}
	for _, notice := range overview.Notices {
		if notice.Code == NoticeDuplicateAlias {
			t.Errorf("overview notices = %#v, want no duplicate_alias", overview.Notices)
		}
	}

	detail, err := service.HostDetail(database, "db-primary")
	if err != nil {
		t.Fatal(err)
	}
	for _, notice := range detail.Effective.Notices {
		if notice.Code == NoticeDuplicateAlias {
			t.Errorf("effective notices = %#v, want no duplicate_alias", detail.Effective.Notices)
		}
	}
	inherited := false
	for _, entry := range detail.Effective.Entries {
		if entry.Keyword == "User" && entry.Values[0] == "ops" && entry.Source.Path == DefaultGroupsFile {
			inherited = true
		}
	}
	if !inherited {
		t.Fatalf("effective entries = %#v, want User ops from the group settings", detail.Effective.Entries)
	}
}

// 書けないグループ設定を通すと、生成ファイルからそのグループが外れ、同じグループの
// ほかの設定まで接続に効かなくなる。接続の編集と同じく、保存の前に断る。
func TestSavingGroupsRefusesAProxyCommandWithAQuoteThatIsNotClosed(t *testing.T) {
	service, workspace := newTestService(t)
	if err := os.Remove(filepath.Join(workspace.Root(), "conf.d", "10-home.conf")); err != nil {
		t.Fatal(err)
	}
	writeGroupFile(t, workspace, "home", "nas.conf", "Host nas\n\tUser aida\n")
	groups := []GroupMetadata{{
		Name: "home",
		Settings: []Setting{
			{Keyword: "ServerAliveInterval", Values: []string{"30"}},
			{Keyword: "ProxyCommand", Values: []string{"nc 'oops %h %p"}},
		},
	}}

	if _, err := service.Preview(EditRequest{Kind: EditGroups, Groups: groups}); !errors.Is(err, ErrUnquotableValue) {
		t.Fatalf("Preview = %v, want ErrUnquotableValue", err)
	}
	if _, err := service.Save(EditRequest{Kind: EditGroups, Groups: groups}); !errors.Is(err, ErrUnquotableValue) {
		t.Fatalf("Save = %v, want ErrUnquotableValue", err)
	}
	if _, err := os.Stat(filepath.Join(workspace.Root(), DefaultGroupsFile)); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("a refused save left the groups file: %v", err)
	}
	if _, err := os.Stat(service.metadata.Path()); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("a refused save left metadata: %v", err)
	}
}

func TestSaveRenameUpdatesTheHostLineAndMetadataTogether(t *testing.T) {
	service, workspace := newTestService(t)
	metadata := NewMetadata()
	metadata.Hosts = []HostMetadata{{Identity: HostIdentity{Path: "config", Alias: "bastion"}, Tags: []string{"keep me"}}}
	seedMetadata(t, service, metadata)

	if _, err := service.Save(EditRequest{
		Kind:     EditRename,
		Path:     "config",
		Base:     serviceMainConfig,
		Alias:    "bastion",
		NewAlias: "jump",
	}); err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains([]byte(readFile(t, workspace, "config")), []byte("Host jump\n")) {
		t.Fatalf("config = %q", readFile(t, workspace, "config"))
	}
	stored, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(stored.Hosts) != 1 || stored.Hosts[0].Identity.Alias != "jump" || strings.Join(stored.Hosts[0].Tags, ",") != "keep me" || stored.Hosts[0].Orphan {
		t.Fatalf("stored metadata = %#v", stored.Hosts)
	}
}

func TestHistoryListsCommitsAndRestoreRevertsOneFile(t *testing.T) {
	service, workspace := newTestService(t)
	if _, err := service.Save(EditRequest{
		Kind:   EditHostFields,
		Path:   "config",
		Base:   serviceMainConfig,
		Alias:  "bastion",
		Fields: []FieldEdit{{Action: ActionSet, Line: 7, Values: []string{"2222"}}},
	}); err != nil {
		t.Fatal(err)
	}

	history, err := service.History()
	if err != nil {
		t.Fatal(err)
	}
	if len(history) != 1 || history[0].Operation != "config.host_fields" || len(history[0].Restorable) != 1 {
		t.Fatalf("history = %#v", history)
	}
	if _, err := service.Restore(RestoreRequest{TransactionID: history[0].ID, Path: "config"}); err != nil {
		t.Fatal(err)
	}
	if readFile(t, workspace, "config") != serviceMainConfig {
		t.Fatalf("config after restore = %q", readFile(t, workspace, "config"))
	}
	if _, err := service.Restore(RestoreRequest{TransactionID: "no-such-transaction", Path: "config"}); !errors.Is(err, storage.ErrUnknownTransaction) {
		t.Fatalf("unknown restore error = %v", err)
	}
}

func snapshotConfigFiles(t *testing.T, workspace *storage.Workspace) map[string]string {
	t.Helper()
	files := map[string]string{}
	root := workspace.Root()
	stateDir := workspace.StateDir()
	err := filepath.WalkDir(root, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.IsDir() {
			if path == stateDir {
				return filepath.SkipDir
			}
			return nil
		}
		contents, readErr := os.ReadFile(path)
		if readErr != nil {
			return readErr
		}
		relative, relErr := filepath.Rel(root, path)
		if relErr != nil {
			return relErr
		}
		files[filepath.ToSlash(relative)] = string(contents)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func TestSaveMoveCommitsBothFilesAndMetadataInOneTransaction(t *testing.T) {
	service, workspace := newTestService(t)
	const untouched = "Host work\n\tUser ops\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "conf.d", "20-work.conf"), []byte(untouched), 0o600); err != nil {
		t.Fatal(err)
	}
	metadata := NewMetadata()
	metadata.Hosts = []HostMetadata{{Identity: HostIdentity{Path: "config", Alias: "bastion"}, Tags: []string{"keep me"}}}
	seedMetadata(t, service, metadata)

	before := snapshotConfigFiles(t, workspace)

	const homeConfig = "Host nas\n\tUser aida\t# personal\n"
	request := EditRequest{
		Kind:            EditMove,
		Path:            "config",
		Base:            serviceMainConfig,
		Alias:           "bastion",
		DestinationPath: "conf.d/10-home.conf",
		DestinationBase: homeConfig,
	}

	preview, err := service.Preview(request)
	if err != nil {
		t.Fatal(err)
	}
	if len(preview.Diffs) != 3 {
		t.Fatalf("move preview diffs = %#v", preview.Diffs)
	}
	if len(preview.Effective) != 1 || preview.Effective[0].Alias != "bastion" {
		t.Fatalf("move preview effective = %#v", preview.Effective)
	}
	wantSourceFile := map[string]string{
		"HostName": "conf.d/10-home.conf",
		"Port":     "conf.d/10-home.conf",
		"User":     "conf.d/10-home.conf",
	}
	if len(preview.Effective[0].Changes) != len(wantSourceFile) {
		t.Fatalf("effective changes = %#v", preview.Effective[0].Changes)
	}
	for _, change := range preview.Effective[0].Changes {
		if !equalStrings(change.Before, change.After) {
			t.Fatalf("moving a block must not change a value: %#v", change)
		}
		want, known := wantSourceFile[change.Keyword]
		if !known {
			t.Fatalf("unexpected changed keyword: %#v", change)
		}
		if change.BeforeSources[0].Path != "config" || change.AfterSources[0].Path != want {
			t.Fatalf("%s source = %#v -> %#v, want it to end in %q", change.Keyword, change.BeforeSources[0], change.AfterSources[0], want)
		}
	}

	result, err := service.Save(request)
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Written) != 3 {
		t.Fatalf("written = %#v", result.Written)
	}

	const wantSourceContents = "# personal configuration\nInclude conf.d/*.conf\n\nHost *\n\tServerAliveInterval 30\n"
	if got := readFile(t, workspace, "config"); got != wantSourceContents {
		t.Fatalf("source = %q", got)
	}
	wantDestination := homeConfig + "\nHost bastion\n\tHostName 203.0.113.10\n\tUser ops\n\tPort 22\n\n"
	if got := readFile(t, workspace, "conf.d/10-home.conf"); got != wantDestination {
		t.Fatalf("destination = %q", got)
	}

	after := snapshotConfigFiles(t, workspace)
	if len(after) != len(before) {
		t.Fatalf("the move added or removed a file: before %v, after %v", before, after)
	}
	touched := map[string]bool{"config": true, "conf.d/10-home.conf": true}
	for path, contents := range after {
		if touched[path] {
			continue
		}
		if contents != before[path] {
			t.Fatalf("%s changed during the move: %q -> %q", path, before[path], contents)
		}
	}
	if after["conf.d/20-work.conf"] != untouched {
		t.Fatalf("an untouched file changed: %q", after["conf.d/20-work.conf"])
	}

	stored, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(stored.Hosts) != 1 {
		t.Fatalf("stored hosts = %#v", stored.Hosts)
	}
	if stored.Hosts[0].Identity.Path != "conf.d/10-home.conf" || strings.Join(stored.Hosts[0].Tags, ",") != "keep me" || stored.Hosts[0].Orphan {
		t.Fatalf("metadata after the move = %#v", stored.Hosts[0])
	}

	if _, err := service.HostDetail("conf.d/10-home.conf", "bastion"); err != nil {
		t.Fatalf("the moved host is not readable at its new path: %v", err)
	}
}

func TestSaveMoveRefusesADuplicateAliasAndANonEditableDestination(t *testing.T) {
	service, workspace := newTestService(t)
	const homeConfig = "Host nas\n\tUser aida\t# personal\n"

	duplicate := EditRequest{
		Kind:            EditMove,
		Path:            "config",
		Base:            serviceMainConfig,
		Alias:           "bastion",
		DestinationPath: "conf.d/10-home.conf",
		DestinationBase: homeConfig + "Host bastion\n\tUser other\n",
	}
	if _, err := service.Save(duplicate); !errors.Is(err, ErrDuplicateDestinationAlias) {
		t.Fatalf("duplicate alias error = %v", err)
	}

	outside := EditRequest{
		Kind:            EditMove,
		Path:            "config",
		Base:            serviceMainConfig,
		Alias:           "bastion",
		DestinationPath: "../.bashrc",
		DestinationBase: "",
	}
	if _, err := service.Save(outside); !errors.Is(err, ErrExternalPath) {
		t.Fatalf("outside destination error = %v", err)
	}

	same := EditRequest{
		Kind:            EditMove,
		Path:            "config",
		Base:            serviceMainConfig,
		Alias:           "bastion",
		DestinationPath: "config",
		DestinationBase: serviceMainConfig,
	}
	if _, err := service.Save(same); !errors.Is(err, ErrSameFileMove) {
		t.Fatalf("same file error = %v", err)
	}

	if got := readFile(t, workspace, "config"); got != serviceMainConfig {
		t.Fatal("a refused move must write nothing")
	}
	if got := readFile(t, workspace, "conf.d/10-home.conf"); got != homeConfig {
		t.Fatal("a refused move must write nothing")
	}
}

func TestSaveMoveReportsAStaleDestinationBase(t *testing.T) {
	service, workspace := newTestService(t)
	if err := os.WriteFile(filepath.Join(workspace.Root(), "conf.d", "10-home.conf"), []byte("Host nas\n\tUser changed\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	stale := EditRequest{
		Kind:            EditMove,
		Path:            "config",
		Base:            serviceMainConfig,
		Alias:           "bastion",
		DestinationPath: "conf.d/10-home.conf",
		DestinationBase: "Host nas\n\tUser aida\t# personal\n",
	}

	_, previewErr := service.Preview(stale)
	var previewConflict *ConflictError
	if !errors.As(previewErr, &previewConflict) {
		t.Fatalf("preview error = %v, want *ConflictError", previewErr)
	}
	if previewConflict.Report.Path != "conf.d/10-home.conf" {
		t.Fatalf("preview conflict report = %#v", previewConflict.Report)
	}

	_, err := service.Save(stale)
	var conflict *ConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("error = %v, want *ConflictError", err)
	}
	if conflict.Report.Path != "conf.d/10-home.conf" {
		t.Fatalf("conflict report = %#v", conflict.Report)
	}
	if got := readFile(t, workspace, "config"); got != serviceMainConfig {
		t.Fatal("a conflicting move must write nothing")
	}
}

func TestSaveMoveReportsAStaleSourceBase(t *testing.T) {
	service, workspace := newTestService(t)
	if err := os.WriteFile(filepath.Join(workspace.Root(), "config"), []byte(serviceMainConfig+"\nHost later\n\tUser other\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	stale := EditRequest{
		Kind:            EditMove,
		Path:            "config",
		Base:            serviceMainConfig,
		Alias:           "bastion",
		DestinationPath: "conf.d/10-home.conf",
		DestinationBase: "Host nas\n\tUser aida\t# personal\n",
	}

	_, previewErr := service.Preview(stale)
	var previewConflict *ConflictError
	if !errors.As(previewErr, &previewConflict) {
		t.Fatalf("preview error = %v, want *ConflictError", previewErr)
	}
	if previewConflict.Report.Path != "config" {
		t.Fatalf("a stale source must name the source file in preview: %#v", previewConflict.Report)
	}

	_, err := service.Save(stale)
	var conflict *ConflictError
	if !errors.As(err, &conflict) {
		t.Fatalf("error = %v, want *ConflictError", err)
	}
	if conflict.Report.Path != "config" {
		t.Fatalf("a stale source must name the source file: %#v", conflict.Report)
	}
	if got := readFile(t, workspace, "conf.d/10-home.conf"); got != "Host nas\n\tUser aida\t# personal\n" {
		t.Fatal("a conflicting move must write nothing")
	}
}

func TestSaveMoveWarnsWhenNoIncludeReachesTheDestination(t *testing.T) {
	service, workspace := newTestService(t)
	const orphanFile = "# not reached by any Include\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "detached.conf"), []byte(orphanFile), 0o600); err != nil {
		t.Fatal(err)
	}

	preview, err := service.Preview(EditRequest{
		Kind:            EditMove,
		Path:            "config",
		Base:            serviceMainConfig,
		Alias:           "bastion",
		DestinationPath: "detached.conf",
		DestinationBase: orphanFile,
	})
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, notice := range preview.Notices {
		if notice.Code == NoticeDestinationNotIncluded && notice.Path == "detached.conf" {
			found = true
		}
	}
	if !found {
		t.Fatalf("notices = %#v, want a destination_not_included notice", preview.Notices)
	}
}

func declareGroup(t *testing.T, service *Service, names ...string) {
	t.Helper()
	metadata := NewMetadata()
	for _, name := range names {
		metadata.Groups = append(metadata.Groups, GroupMetadata{Name: name})
	}
	base := loadMetadata(t, service).Groups
	if _, err := service.Save(EditRequest{Kind: EditGroups, GroupsBase: base, Groups: metadata.Groups}); err != nil {
		t.Fatalf("declare %v: %v", names, err)
	}
}

func TestMoveHostIntoAGroupDerivesTheDestinationPath(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "work")

	const homeConfig = "Host nas\n\tUser aida\t# personal\n"
	if _, err := service.Save(EditRequest{
		Kind:             EditMove,
		Path:             "conf.d/10-home.conf",
		Base:             homeConfig,
		Alias:            "nas",
		DestinationGroup: "work",
	}); err != nil {
		t.Fatalf("Save error = %v", err)
	}

	moved := readFile(t, workspace, "connections/work/10-home.conf")
	if moved != homeConfig {
		t.Errorf("moved block = %q, want the bytes it had", moved)
	}
	if readFile(t, workspace, "conf.d/10-home.conf") != "" {
		t.Errorf("the source still declares the host")
	}
}

func TestMoveHostFromTheEntryFileIntoAGroupLandsWhereTheIncludeReadsIt(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "work")

	if _, err := service.Save(EditRequest{
		Kind:             EditMove,
		Path:             "config",
		Base:             readFile(t, workspace, "config"),
		Alias:            "bastion",
		DestinationGroup: "work",
	}); err != nil {
		t.Fatalf("Save error = %v", err)
	}

	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	var moved *HostEntry
	for index := range overview.Hosts {
		if overview.Hosts[index].Identity.Alias == "bastion" {
			moved = &overview.Hosts[index]
		}
	}
	if moved == nil {
		t.Fatal("the moved connection is not read back: no Include reaches where it was written")
	}
	if moved.Group != "work" {
		t.Errorf("group = %q, want work", moved.Group)
	}
}

func TestMoveHostIntoADeclaredGroupDoesNotWarnThatNoIncludeReachesIt(t *testing.T) {
	service, _ := newTestService(t)
	declareGroup(t, service, "work")

	preview, err := service.Preview(EditRequest{
		Kind:             EditMove,
		Path:             "conf.d/10-home.conf",
		Base:             "Host nas\n\tUser aida\t# personal\n",
		Alias:            "nas",
		DestinationGroup: "work",
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, notice := range preview.Notices {
		if notice.Code == NoticeDestinationNotIncluded {
			t.Fatalf("the group's Include reaches the destination: %#v", preview.Notices)
		}
	}
}

func TestMoveHostIntoAGroupUpdatesTheMetadataIdentityInTheSameTransaction(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "work")

	metadata := NewMetadata()
	metadata.Groups = []GroupMetadata{{Name: "work"}}
	metadata.Hosts = []HostMetadata{{
		Identity: HostIdentity{Path: "conf.d/10-home.conf", Alias: "nas"},
		Tags:     []string{"personal"},
		Colour:   "#22d3ee",
		Order:    3,
	}}
	seedMetadata(t, service, metadata)

	if _, err := service.Save(EditRequest{
		Kind:             EditMove,
		Path:             "conf.d/10-home.conf",
		Base:             "Host nas\n\tUser aida\t# personal\n",
		Alias:            "nas",
		DestinationGroup: "work",
	}); err != nil {
		t.Fatalf("Save error = %v", err)
	}

	stored, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(stored.Hosts) != 1 {
		t.Fatalf("hosts = %#v", stored.Hosts)
	}
	host := stored.Hosts[0]
	if host.Identity.Path != "connections/work/10-home.conf" || host.Orphan {
		t.Errorf("identity = %#v", host)
	}
	if host.Colour != "#22d3ee" || host.Order != 3 || len(host.Tags) != 1 {
		t.Errorf("the entry lost presentation on the way: %#v", host)
	}

	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range overview.Hosts {
		if entry.Identity.Alias == "nas" && entry.Group != "work" {
			t.Errorf("projected group = %q, want work", entry.Group)
		}
	}
	_ = workspace
}

func TestMoveHostIntoAnUndeclaredGroupIsRefusedAndLeavesNoDirectory(t *testing.T) {
	service, workspace := newTestService(t)

	_, err := service.Save(EditRequest{
		Kind:             EditMove,
		Path:             "conf.d/10-home.conf",
		Base:             "Host nas\n\tUser aida\t# personal\n",
		Alias:            "nas",
		DestinationGroup: "marketing",
	})
	if !errors.Is(err, ErrGroupNotDeclared) {
		t.Fatalf("Save error = %v, want ErrGroupNotDeclared", err)
	}
	if _, statErr := os.Stat(filepath.Join(workspace.Root(), "connections")); !errors.Is(statErr, os.ErrNotExist) {
		t.Errorf("a refused move created the connections directory: %v", statErr)
	}
}

func TestMoveHostRefusesBothADestinationGroupAndAPath(t *testing.T) {
	service, _ := newTestService(t)
	declareGroup(t, service, "work")

	_, err := service.Save(EditRequest{
		Kind:             EditMove,
		Path:             "conf.d/10-home.conf",
		Base:             "Host nas\n\tUser aida\t# personal\n",
		Alias:            "nas",
		DestinationGroup: "work",
		DestinationPath:  "conf.d/20-work.conf",
	})
	if !errors.Is(err, ErrAmbiguousDestination) {
		t.Fatalf("Save error = %v, want ErrAmbiguousDestination", err)
	}
}

func TestASecondConnectionCanBeMovedIntoAGroupThatAlreadyHoldsOne(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "work")

	const both = "Host nas\n\tUser aida\n\nHost printer\n\tHostName 198.51.100.30\n"
	if err := os.WriteFile(
		filepath.Join(workspace.Root(), filepath.FromSlash("conf.d/10-home.conf")), []byte(both), 0o600,
	); err != nil {
		t.Fatal(err)
	}

	if _, err := service.Save(EditRequest{
		Kind: EditMove, Path: "conf.d/10-home.conf", Base: both,
		Alias: "nas", DestinationGroup: "work",
	}); err != nil {
		t.Fatalf("the first move = %v", err)
	}

	remaining := readFile(t, workspace, "conf.d/10-home.conf")
	if _, err := service.Save(EditRequest{
		Kind: EditMove, Path: "conf.d/10-home.conf", Base: remaining,
		Alias: "printer", DestinationGroup: "work",
	}); err != nil {
		t.Fatalf("the second move into the same group = %v", err)
	}

	moved := readFile(t, workspace, "connections/work/10-home.conf")
	if !strings.Contains(moved, "Host nas") || !strings.Contains(moved, "Host printer") {
		t.Errorf("the group file holds %q, want both connections", moved)
	}
	if readFile(t, workspace, "conf.d/10-home.conf") != "" {
		t.Errorf("the source still holds something: %q", readFile(t, workspace, "conf.d/10-home.conf"))
	}
}

func TestAGroupMoveStillRefusesAFileThatChangedUnderIt(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "work")

	const both = "Host nas\n\tUser aida\n\nHost printer\n\tHostName 198.51.100.30\n"
	if err := os.WriteFile(
		filepath.Join(workspace.Root(), filepath.FromSlash("conf.d/10-home.conf")), []byte(both), 0o600,
	); err != nil {
		t.Fatal(err)
	}
	if _, err := service.Save(EditRequest{
		Kind: EditMove, Path: "conf.d/10-home.conf", Base: both,
		Alias: "nas", DestinationGroup: "work",
	}); err != nil {
		t.Fatalf("the first move = %v", err)
	}

	var conflict *ConflictError
	_, err := service.Save(EditRequest{
		Kind: EditMove, Path: "conf.d/10-home.conf", Base: both,
		Alias: "printer", DestinationGroup: "work",
	})
	if !errors.As(err, &conflict) {
		t.Fatalf("Save = %v, want a conflict on the stale source", err)
	}
	if conflict.Report.Path != "conf.d/10-home.conf" {
		t.Errorf("the conflict names %q, want the source", conflict.Report.Path)
	}
}

func TestRenameOntoAnAliasAnotherFileDeclaresIsRefused(t *testing.T) {
	service, workspace := newTestService(t)
	before := readFile(t, workspace, "conf.d/10-home.conf")

	_, err := service.Save(EditRequest{
		Kind:     EditRename,
		Path:     "conf.d/10-home.conf",
		Base:     before,
		Alias:    "nas",
		NewAlias: "bastion", // エントリファイルによって宣言されている
	})
	if !errors.Is(err, ErrAliasAlreadyDeclared) {
		t.Fatalf("Save error = %v, want ErrAliasAlreadyDeclared", err)
	}
	if readFile(t, workspace, "conf.d/10-home.conf") != before {
		t.Error("a refused rename changed the file")
	}
}

func TestRenameOntoAnAliasTheSameFileDeclaresIsRefused(t *testing.T) {
	service, workspace := newTestService(t)
	const two = "Host nas\n\tUser aida\n\nHost attic\n\tUser aida\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "conf.d", "10-home.conf"),
		[]byte(two), 0o600); err != nil {
		t.Fatal(err)
	}

	_, err := service.Save(EditRequest{
		Kind: EditRename, Path: "conf.d/10-home.conf", Base: two,
		Alias: "nas", NewAlias: "attic",
	})
	if !errors.Is(err, ErrAliasAlreadyDeclared) {
		t.Fatalf("Save error = %v, want ErrAliasAlreadyDeclared", err)
	}
}

func TestRenameToAFreeAliasStillWorks(t *testing.T) {
	service, workspace := newTestService(t)
	before := readFile(t, workspace, "conf.d/10-home.conf")

	if _, err := service.Save(EditRequest{
		Kind: EditRename, Path: "conf.d/10-home.conf", Base: before,
		Alias: "nas", NewAlias: "attic",
	}); err != nil {
		t.Fatalf("Save error = %v", err)
	}
	if got := readFile(t, workspace, "conf.d/10-home.conf"); !strings.Contains(got, "Host attic") {
		t.Errorf("file = %q, want the renamed alias", got)
	}
}

func TestDuplicateOntoAnExistingAliasIsRefusedWithoutWriting(t *testing.T) {
	service, workspace := newTestService(t)
	before := readFile(t, workspace, "config")

	_, err := service.Save(EditRequest{
		Kind: EditDuplicate, Path: "config", Base: before,
		Alias: "bastion", NewAlias: "nas",
	})
	if !errors.Is(err, ErrAliasAlreadyDeclared) {
		t.Fatalf("Save error = %v, want ErrAliasAlreadyDeclared", err)
	}
	if got := readFile(t, workspace, "config"); got != before {
		t.Error("a refused duplicate changed the file")
	}
}

func TestDuplicateToAFreeAliasCopiesTheBlockAndItsComment(t *testing.T) {
	service, workspace := newTestService(t)
	const source = "# production gateway\nHost bastion\n\tHostName 203.0.113.10\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "config"), []byte(source), 0o600); err != nil {
		t.Fatal(err)
	}

	result, err := service.Save(EditRequest{
		Kind: EditDuplicate, Path: "config", Base: source,
		Alias: "bastion", NewAlias: "bastion-copy",
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Preview.Operation != "config.duplicate" {
		t.Fatalf("operation = %q", result.Preview.Operation)
	}
	got := readFile(t, workspace, "config")
	if strings.Count(got, "# production gateway") != 2 ||
		!strings.Contains(got, "Host bastion-copy\n\tHostName 203.0.113.10\n") {
		t.Fatalf("duplicated config = %q", got)
	}
}

func TestOverviewReportsAConnectionFileNothingIncludes(t *testing.T) {
	service, workspace := newTestService(t)
	if err := workspace.EnsureDirectory(filepath.Join(workspace.Root(), "connections")); err != nil {
		t.Fatal(err)
	}
	stray := filepath.Join(workspace.Root(), "connections", "orphan.conf")
	if err := os.WriteFile(stray, []byte("Host nowhere\n\tUser nobody\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, notice := range overview.Notices {
		if notice.Code == NoticeGroupFileUnreached && notice.Path == "connections/orphan.conf" {
			found = true
		}
	}
	if !found {
		t.Errorf("notices = %#v, want group_file_unreached for connections/orphan.conf", overview.Notices)
	}
}

func TestOverviewDoesNotCallAReachedGroupFileUnreached(t *testing.T) {
	service, workspace := newTestService(t)
	declareGroup(t, service, "work")
	writeGroupFile(t, workspace, "work", "hosts.conf", "Host inwork\n\tUser aida\n")

	overview, err := service.Overview()
	if err != nil {
		t.Fatal(err)
	}
	for _, notice := range overview.Notices {
		if notice.Code == NoticeGroupFileUnreached {
			t.Errorf("a file a group Include reaches was called unreached: %#v", notice)
		}
	}
}

func TestOverviewNeverSendsANullListForARequiredArray(t *testing.T) {
	workspace := newTestWorkspace(t)
	manager := storage.NewManager(workspace, time.Now, rand.Reader)
	service := NewService(workspace, manager)

	overview, err := service.Overview()
	if err != nil {
		t.Fatalf("Overview() = %v", err)
	}

	value := reflect.ValueOf(overview)
	for index := 0; index < value.NumField(); index++ {
		field := value.Type().Field(index)
		if field.Type.Kind() != reflect.Slice {
			continue
		}
		if strings.Contains(field.Tag.Get("json"), ",omitempty") {
			continue
		}
		if value.Field(index).IsNil() {
			t.Errorf("%s is nil, so it reaches the browser as null instead of []", field.Name)
		}
	}
}

func TestRestoringTheVaultFromHistoryReloadsItAndLaterSavesWork(t *testing.T) {
	harness := newConnectionUpdateHarness(t, "Host web\n  HostName web.example.com\n")
	if err := setTestBoundPassword(harness, "web", "kept"); err != nil {
		t.Fatal(err)
	}
	if err := setTestBoundPassword(harness, "web", "replaced"); err != nil {
		t.Fatal(err)
	}
	history, err := harness.service.History()
	if err != nil {
		t.Fatal(err)
	}
	// 新しい順に並ぶ。先頭の変更の前の世代に "kept" が入っている。
	if _, err := harness.service.Restore(RestoreRequest{TransactionID: history[0].ID, Path: secret.WorkspacePath}); err != nil {
		t.Fatal(err)
	}
	if got := testBoundPasswordFor(harness.secrets, "web"); got != "kept" {
		t.Errorf("password after restore = %q", got)
	}
	if err := setTestBoundPassword(harness, "web", "next"); err != nil {
		t.Errorf("a save after restoring the vault: %v", err)
	}
	if got := testBoundPasswordFor(harness.secrets, "web"); got != "next" {
		t.Errorf("password after the next save = %q", got)
	}
}
