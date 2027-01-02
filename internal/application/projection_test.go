package application

import (
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/config"
)

const projectionConfig = `# personal configuration
Include conf.d/*.conf

Host bastion jump.example.com
	HostName=203.0.113.10
	User ops
	Port 22
	ProxyJump edge
	UnknownFutureDirective yes
	# keep this comment
	SetEnv EDITOR=vi

Host !secret *.internal
	User internal-user

Host *
	ServerAliveInterval 30
`

func TestProjectHostsListsEveryBlockWithItsRealNature(t *testing.T) {
	graph := newTestGraph(t, map[string]string{
		"config":              projectionConfig,
		"conf.d/10-home.conf": "Host nas\n\tUser aida\nHost nas\n\tUser duplicate\n",
	})

	hosts, notices := ProjectHosts(graph, testRoot)
	if len(hosts) != 5 {
		t.Fatalf("hosts = %#v", hosts)
	}

	first := hosts[0]
	if first.Identity.Alias != "nas" || first.Identity.Path != "conf.d/10-home.conf" {
		t.Fatalf("first host = %#v", first)
	}
	if !first.Editable || first.Wildcard || first.Negated || first.Duplicate {
		t.Fatalf("first host flags = %#v", first)
	}
	if hosts[1].Identity.Alias != "nas" || !hosts[1].Duplicate {
		t.Fatalf("duplicate host = %#v", hosts[1])
	}
	if hosts[2].Identity.Alias != "bastion" || hosts[2].Line != 4 {
		t.Fatalf("bastion host = %#v", hosts[2])
	}
	if len(hosts[2].Patterns) != 2 || hosts[2].Patterns[1] != "jump.example.com" {
		t.Fatalf("bastion patterns = %#v", hosts[2].Patterns)
	}
	if !hosts[3].Negated || !hosts[3].Wildcard || !hosts[3].Identity.IsZero() {
		t.Fatalf("negated host = %#v", hosts[3])
	}
	if !hosts[4].Wildcard || !hosts[4].Identity.IsZero() {
		t.Fatalf("wildcard host = %#v", hosts[4])
	}

	codes := map[string]bool{}
	for _, notice := range notices {
		codes[notice.Code] = true
	}
	for _, want := range []string{NoticeDuplicateAlias, NoticeNegatedPattern, NoticeUnnamedHostBlock, NoticeWildcardShadow} {
		if !codes[want] {
			t.Errorf("missing notice %q in %#v", want, notices)
		}
	}
}

func TestProjectHostFormKeepsEveryDirectiveIncludingUnknownOnes(t *testing.T) {
	graph := newTestGraph(t, map[string]string{"config": projectionConfig})

	form, err := ProjectHostForm(graph, testRoot, HostIdentity{Path: "config", Alias: "bastion"})
	if err != nil {
		t.Fatal(err)
	}
	if len(form.Fields) != 6 {
		t.Fatalf("fields = %#v", form.Fields)
	}
	wantFields := []struct {
		keyword  string
		category FieldCategory
		values   []string
		line     int
	}{
		{"HostName", CategoryBasic, []string{"203.0.113.10"}, 5},
		{"User", CategoryBasic, []string{"ops"}, 6},
		{"Port", CategoryBasic, []string{"22"}, 7},
		{"ProxyJump", CategoryJump, []string{"edge"}, 8},
		{"UnknownFutureDirective", CategoryAdvanced, []string{"yes"}, 9},
		{"SetEnv", CategoryAdvanced, []string{"EDITOR=vi"}, 11},
	}
	for index, want := range wantFields {
		field := form.Fields[index]
		if field.Keyword != want.keyword || field.Category != want.category || field.Line != want.line {
			t.Fatalf("field[%d] = %#v, want %q %q line %d", index, field, want.keyword, want.category, want.line)
		}
		if len(field.Values) != len(want.values) || field.Values[0] != want.values[0] {
			t.Fatalf("field[%d] values = %#v, want %#v", index, field.Values, want.values)
		}
		if !field.Editable {
			t.Fatalf("field[%d] must be editable", index)
		}
	}
	if form.Raw != "Host bastion jump.example.com\n\tHostName=203.0.113.10\n\tUser ops\n\tPort 22\n\tProxyJump edge\n\tUnknownFutureDirective yes\n\t# keep this comment\n\tSetEnv EDITOR=vi\n\n" {
		t.Fatalf("raw block = %q", form.Raw)
	}
}

func TestProjectHostsFlagsAnAliasDeclaredInAnotherFile(t *testing.T) {
	graph := newTestGraph(t, map[string]string{
		"config":              "Include conf.d/*.conf\n\nHost nas\n\tUser aida\n",
		"conf.d/10-home.conf": "Host nas\n\tUser someone-else\n",
	})

	hosts, notices := ProjectHosts(graph, testRoot)
	claiming := []HostEntry{}
	for _, host := range hosts {
		if host.Identity.Alias == "nas" {
			claiming = append(claiming, host)
		}
	}
	if len(claiming) != 2 {
		t.Fatalf("hosts claiming nas = %d, want 2", len(claiming))
	}
	if claiming[0].Duplicate {
		t.Errorf("the first block read must not be flagged: %#v", claiming[0])
	}
	if !claiming[1].Duplicate {
		t.Errorf("the shadowed block is not flagged: %#v", claiming[1])
	}
	found := false
	for _, notice := range notices {
		if notice.Code == NoticeDuplicateAlias && notice.Detail == "nas" {
			found = true
			if notice.Path != claiming[1].File.Path {
				t.Errorf("the notice names %q, want the shadowed block's file %q",
					notice.Path, claiming[1].File.Path)
			}
			want := NoticeLocation{Path: claiming[0].File.Path, Line: claiming[0].Line}
			if notice.Related != want {
				t.Errorf("the notice relates %#v, want the block OpenSSH reads first %#v", notice.Related, want)
			}
		}
	}
	if !found {
		t.Errorf("notices = %#v, want a duplicate_alias for nas", notices)
	}
}

func TestProjectHostsLeavesOutTheGroupSettingsFile(t *testing.T) {
	graph := newTestGraph(t, map[string]string{
		"config": RegionStartMarker + "\nInclude connections/production/*.conf\nInclude " +
			DefaultGroupsFile + "\n" + RegionEndMarker + "\n",
		"connections/production/db.conf": "Host db-primary\n\tHostName 203.0.113.20\n",
		DefaultGroupsFile:                "Host db-primary\n\tUser ops\n",
	})

	hosts, notices := ProjectHosts(graph, testRoot)
	if len(hosts) != 1 || hosts[0].File.Path != "connections/production/db.conf" || hosts[0].Duplicate {
		t.Fatalf("hosts = %#v, want only the connection in its group directory", hosts)
	}
	for _, notice := range notices {
		if notice.Code == NoticeDuplicateAlias {
			t.Errorf("notices = %#v, want no duplicate_alias", notices)
		}
	}
}

func TestProjectHostFormRawStopsAtTheGeneratedRegion(t *testing.T) {
	graph := newTestGraph(t, map[string]string{"config": "Host bastion\n\tUser ops\n\n" +
		RegionStartMarker + "\nInclude connections/work/*.conf\n" + RegionEndMarker + "\n\nHost *\n\tServerAliveInterval 30\n"})

	form, err := ProjectHostForm(graph, testRoot, HostIdentity{Path: "config", Alias: "bastion"})
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(form.Raw, RegionStartMarker) || strings.Contains(form.Raw, "Include connections/") {
		t.Errorf("raw block carried the generated region:\n%s", form.Raw)
	}
}

func TestProjectHostFormFlagsDangerousDirectivesAndUnstructuredLines(t *testing.T) {
	graph := newTestGraph(t, map[string]string{
		"config": "Host risky\n\tProxyCommand /usr/bin/nc %h %p\n\tLocalCommand echo hi\n\tSendEnv \"broken\n",
	})

	form, err := ProjectHostForm(graph, testRoot, HostIdentity{Path: "config", Alias: "risky"})
	if err != nil {
		t.Fatal(err)
	}
	if len(form.Fields) != 2 || !form.Fields[0].Dangerous || !form.Fields[1].Dangerous {
		t.Fatalf("fields = %#v", form.Fields)
	}
	if form.Fields[0].Category != CategoryJump || form.Fields[1].Category != CategoryAdvanced {
		t.Fatalf("categories = %#v", form.Fields)
	}
	codes := map[string]bool{}
	for _, notice := range form.Notices {
		codes[notice.Code] = true
	}
	if !codes[NoticeDangerousDirective] || !codes[NoticeUnstructuredLine] {
		t.Fatalf("notices = %#v", form.Notices)
	}
}

// 画面は values が配列でない応答を断る。値を書いていない行が1つあるだけで、接続先を開けなくならないこと。
func TestALineWithoutAValueIsSentWithAnEmptyListOfValues(t *testing.T) {
	graph := newTestGraph(t, map[string]string{
		"config": "Host pelican\n\tUser\n\tServerAliveInterval # later\n\tProxyCommand\n",
	})

	form, err := ProjectHostForm(graph, testRoot, HostIdentity{Path: "config", Alias: "pelican"})
	if err != nil {
		t.Fatal(err)
	}
	if len(form.Fields) != 3 {
		t.Fatalf("fields = %#v", form.Fields)
	}
	for _, field := range form.Fields {
		encoded, err := json.Marshal(field)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(encoded), `"values":[]`) {
			t.Errorf("%s was sent as %s, want an empty list of values", field.Keyword, encoded)
		}
	}
}

func TestProjectHostFormRejectsAnUnknownIdentity(t *testing.T) {
	graph := newTestGraph(t, map[string]string{"config": "Host bastion\n\tUser ops\n"})
	if _, err := ProjectHostForm(graph, testRoot, HostIdentity{Path: "config", Alias: "absent"}); !errors.Is(err, ErrHostNotFound) {
		t.Fatalf("error = %v, want ErrHostNotFound", err)
	}
}

func TestNewDiagnosticViewKeepsExternalPathsVisible(t *testing.T) {
	inside := NewDiagnosticView(testRoot, config.Diagnostic{
		Severity: config.SeverityWarning,
		Code:     config.DiagnosticIncludeNoMatch,
		Path:     filepath.Join(testRoot, "config"),
		Line:     3,
		Detail:   filepath.Join(testRoot, "conf.d", "*.conf"),
	})
	if inside.Severity != "warning" || inside.Path != "config" || inside.External {
		t.Fatalf("inside view = %#v", inside)
	}
	outside := NewDiagnosticView(testRoot, config.Diagnostic{
		Severity: config.SeverityInfo,
		Code:     config.DiagnosticIncludeOutsideRoot,
		Path:     testOutside,
	})
	if !outside.External || outside.Path != "" || outside.Absolute != testOutside {
		t.Fatalf("outside view = %#v", outside)
	}
}

func TestHostEntryGroupComesFromTheDirectoryNotFromMetadata(t *testing.T) {
	graph := newTestGraph(t, map[string]string{
		"config":                    "Include connections/work/*.conf\nInclude connections/*.conf\n",
		"connections/work/web.conf": "Host web-1\n\tHostName 203.0.113.10\n",
		"connections/loose.conf":    "Host loose\n\tHostName 203.0.113.11\n",
	})
	hosts, _ := ProjectHosts(graph, testRoot)

	byAlias := map[string]HostEntry{}
	for _, host := range hosts {
		byAlias[host.Identity.Alias] = host
	}
	if got := byAlias["web-1"].Group; got != "work" {
		t.Errorf("web-1 group = %q, want work", got)
	}
	if got := byAlias["loose"].Group; got != "" {
		t.Errorf("loose group = %q, want none", got)
	}
}
