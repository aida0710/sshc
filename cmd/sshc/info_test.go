package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/platform/windowsacl/acltest"
)

func writeInfoFixture(t *testing.T) string {
	t.Helper()
	home := t.TempDir()
	root := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(filepath.Join(root, "conf.d"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "sshc"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "config"), []byte("Include conf.d/*.conf\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	configuration := `Host bastion
  HostName bastion.internal
  User jump-user

Host edge
  HostName edge.internal
  User operator
  IdentityFile ~/.ssh/id_edge
  IdentitiesOnly yes
  ProxyJump bastion
  PreferredAuthentications publickey,password
  RequestTTY force
  StrictHostKeyChecking yes
  ConnectTimeout 9
  ServerAliveInterval 15
  ServerAliveCountMax 4
  ForwardAgent yes

Match host edge.internal user operator
  Port 2200

Host secret-route
  HostName secret.internal
  ProxyCommand sh -c 'PROXY_SECRET_SENTINEL'
  SetEnv API_TOKEN=ENV_SECRET_SENTINEL
`
	if err := os.WriteFile(filepath.Join(root, "conf.d", "targets.conf"), []byte(configuration), 0o600); err != nil {
		t.Fatal(err)
	}
	metadata := `{
  "schemaVersion": 9,
  "groupsFile": "groups.sshc.conf",
  "vpnProfiles": [{
    "name": "tundra",
    "backend": "wireguard",
    "target": "10.9.9.1:2200",
    "wireguard": {
      "server": "vpn.example.jp:51820",
      "peerPublicKey": "bBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBA=",
      "address": "10.9.9.2/32"
    }
  }],
  "hosts": [{
    "identity": {"path": "conf.d/targets.conf", "alias": "edge"},
    "encoding": "shift_jis",
    "vpn": "tundra"
  }]
}
`
	acltest.WritePrivateFile(t, filepath.Join(root, "sshc", "metadata.json"), []byte(metadata))
	return home
}

func TestInfoJSONUsesTheConnectionTargetWithoutAnEngine(t *testing.T) {
	home := writeInfoFixture(t)
	var stdout, stderr strings.Builder
	if code := runInfo("edge", home, true, &stdout, &stderr); code != 0 {
		t.Fatalf("runInfo = %d, stderr = %s", code, stderr.String())
	}
	if stderr.Len() != 0 {
		t.Fatalf("stderr = %q", stderr.String())
	}
	var got infoDocument
	decodeCommandSuccess(t, stdout.String(), &got)
	if got.SchemaVersion != 1 || got.Alias != "edge" {
		t.Fatalf("identity = %+v", got)
	}
	if got.Destination != (infoDestination{HostName: "edge.internal", User: "operator", Port: "2200"}) {
		t.Fatalf("destination = %+v", got.Destination)
	}
	wantIdentity := filepath.Join(home, ".ssh", "id_edge")
	if len(got.IdentityFiles) != 1 || got.IdentityFiles[0] != wantIdentity || !got.IdentitiesOnly {
		t.Fatalf("identities = %q, only = %v", got.IdentityFiles, got.IdentitiesOnly)
	}
	if len(got.ProxyJump) != 1 || got.ProxyJump[0].Alias != "bastion" ||
		got.ProxyJump[0].Destination != (infoDestination{HostName: "bastion.internal", User: "jump-user", Port: "22"}) {
		t.Fatalf("proxy jump = %+v", got.ProxyJump)
	}
	if got.Encoding != "shift_jis" || strings.Join(got.AuthenticationMethods, ",") != "publickey,password" {
		t.Fatalf("encoding/auth = %q/%q", got.Encoding, got.AuthenticationMethods)
	}
	if got.RequestTTY != "force" || got.StrictHostKeyChecking != "yes" ||
		got.ConnectTimeoutSeconds != 9 || got.ServerAliveIntervalSeconds != 15 ||
		got.ServerAliveCountMax != 4 || !got.AgentForward {
		t.Fatalf("connection options = %+v", got)
	}
	if got.IdentityFiles == nil || got.ProxyJump == nil || got.AuthenticationMethods == nil || got.Notices == nil {
		t.Fatalf("JSON arrays must not be null: %+v", got)
	}
}

// どのVPNルートを通るかは、接続する前に読めなければ意味がない。
func TestInfoNamesTheVPNRouteTheConnectionTakes(t *testing.T) {
	home := writeInfoFixture(t)
	var stdout, stderr strings.Builder

	if code := runInfo("edge", home, false, &stdout, &stderr); code != 0 {
		t.Fatalf("runInfo = %d, stderr = %s", code, stderr.String())
	}

	if row := infoRow(stdout.String(), "vpn"); row != "tundra" {
		t.Fatalf("vpn = %q\n%s", row, stdout.String())
	}
	stdout.Reset()
	if code := runInfo("secret-route", home, false, &stdout, &stderr); code != 0 {
		t.Fatalf("runInfo = %d, stderr = %s", code, stderr.String())
	}
	if row := infoRow(stdout.String(), "vpn"); row != "not configured" {
		t.Fatalf("VPNを通らない接続の vpn = %q\n%s", row, stdout.String())
	}
}

// infoRow は、人向けの表からその名前の値を取り出す。
func infoRow(output, name string) string {
	for _, line := range strings.Split(output, "\n") {
		if strings.HasPrefix(line, name+" ") {
			return strings.TrimSpace(strings.TrimPrefix(line, name))
		}
	}
	return ""
}

func TestInfoProxyJumpOrderMatchesTheNestedConnectionRoute(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	configuration := `Host gateway
  HostName gateway.internal
Host bastion
  HostName bastion.internal
  ProxyJump gateway
Host nested
  HostName nested.internal
  ProxyJump bastion
`
	if err := os.WriteFile(filepath.Join(home, ".ssh", "config"), []byte(configuration), 0o600); err != nil {
		t.Fatal(err)
	}
	var stdout, stderr strings.Builder
	if code := runInfo("nested", home, true, &stdout, &stderr); code != 0 {
		t.Fatalf("runInfo = %d, stderr = %s", code, stderr.String())
	}
	var got infoDocument
	decodeCommandSuccess(t, stdout.String(), &got)
	if len(got.ProxyJump) != 2 || got.ProxyJump[0].Alias != "gateway" ||
		got.ProxyJump[1].Alias != "bastion" {
		t.Fatalf("proxy jump route = %+v", got.ProxyJump)
	}
}

func TestInfoNeverPrintsSetEnvOrProxyCommandContents(t *testing.T) {
	home := writeInfoFixture(t)
	for _, asJSON := range []bool{false, true} {
		var stdout, stderr strings.Builder
		if code := runInfo("secret-route", home, asJSON, &stdout, &stderr); code != 0 {
			t.Fatalf("json=%v: runInfo = %d, stderr = %s", asJSON, code, stderr.String())
		}
		printed := stdout.String() + stderr.String()
		for _, secret := range []string{"PROXY_SECRET_SENTINEL", "ENV_SECRET_SENTINEL", "API_TOKEN"} {
			if strings.Contains(printed, secret) {
				t.Fatalf("json=%v: output leaked %q:\n%s", asJSON, secret, printed)
			}
		}
		if !strings.Contains(printed, "proxy") {
			t.Fatalf("json=%v: configured proxy was omitted entirely:\n%s", asJSON, printed)
		}
	}
}

func TestInfoRedactsUserAuthoredNoticeDetails(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	const secret = "NOTICE_SECRET_SENTINEL"
	configuration := "Host noticed\n  HostName noticed.internal\n  LocalForward " + secret + "\x1b[31m\n"
	if err := os.WriteFile(filepath.Join(home, ".ssh", "config"), []byte(configuration), 0o600); err != nil {
		t.Fatal(err)
	}

	for _, asJSON := range []bool{false, true} {
		var stdout, stderr strings.Builder
		if code := runInfo("noticed", home, asJSON, &stdout, &stderr); code != 0 {
			t.Fatalf("json=%v: runInfo = %d, stderr = %s", asJSON, code, stderr.String())
		}
		printed := stdout.String() + stderr.String()
		if strings.Contains(printed, secret) || strings.Contains(printed, "\x1b") {
			t.Fatalf("json=%v: notice leaked user-authored content: %q", asJSON, printed)
		}
		if !strings.Contains(printed, "localforward") || !strings.Contains(printed, "not applied exactly") {
			t.Fatalf("json=%v: safe notice was lost: %q", asJSON, printed)
		}
	}
}

func TestInfoHumanOutputIncludesResolvedDefaults(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(home, ".ssh", "config"), []byte("Host plain\n  HostName plain.internal\n  User operator\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	var stdout, stderr strings.Builder
	if code := runInfo("plain", home, false, &stdout, &stderr); code != 0 {
		t.Fatalf("runInfo = %d, stderr = %s", code, stderr.String())
	}
	for _, want := range []string{"alias", "plain", "host", "plain.internal", "user", "operator", "port", "22", "encoding", "utf-8"} {
		if !strings.Contains(stdout.String(), want) {
			t.Errorf("human info lacks %q:\n%s", want, stdout.String())
		}
	}
}

// 0s と出すと、すぐに時間切れになるように読める。実際には、書かれていなければ既定の時間だけ待つ。
func TestInfoShowsTheTimeoutUsedWhenNoneIsConfigured(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	configuration := "Host plain zero timed\n  HostName 192.0.2.5\n  User operator\nHost zero\n  ConnectTimeout 0\nHost timed\n  ConnectTimeout 1m30s\n"
	if err := os.WriteFile(filepath.Join(home, ".ssh", "config"), []byte(configuration), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		alias, shown string
		// seconds は --json の値で、設定に書かれた秒数である。書かれていなければ 0 のままにする。
		seconds int64
	}{
		{alias: "plain", shown: "30s (default)", seconds: 0},
		{alias: "zero", shown: "30s (default)", seconds: 0},
		{alias: "timed", shown: "90s", seconds: 90},
	} {
		var stdout, stderr strings.Builder
		if code := runInfo(test.alias, home, false, &stdout, &stderr); code != 0 {
			t.Fatalf("runInfo(%s) = %d, stderr = %s", test.alias, code, stderr.String())
		}
		if row := infoRow(stdout.String(), "connect timeout"); row != test.shown {
			t.Errorf("%s: connect timeout = %q, want %q", test.alias, row, test.shown)
		}
		stdout.Reset()
		if code := runInfo(test.alias, home, true, &stdout, &stderr); code != 0 {
			t.Fatalf("runInfo(%s, json) = %d, stderr = %s", test.alias, code, stderr.String())
		}
		var document infoDocument
		decodeCommandSuccess(t, stdout.String(), &document)
		if document.ConnectTimeoutSeconds != test.seconds {
			t.Errorf("%s: connectTimeoutSeconds = %d, want %d", test.alias, document.ConnectTimeoutSeconds, test.seconds)
		}
	}
}

func TestInfoRefusesInvalidAndUnresolvableAliasesWithoutPartialOutput(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	configuration := "Host refused\n  HostName refused.internal\nMatch exec true\n  Port 2200\n"
	if err := os.WriteFile(filepath.Join(home, ".ssh", "config"), []byte(configuration), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		alias string
		code  int
	}{
		{alias: "-option", code: 2},
		{alias: "refused", code: 1},
	} {
		var stdout, stderr strings.Builder
		if code := runInfo(test.alias, home, false, &stdout, &stderr); code != test.code {
			t.Errorf("runInfo(%q) = %d, want %d", test.alias, code, test.code)
		}
		if stdout.Len() != 0 {
			t.Errorf("runInfo(%q) left partial stdout %q", test.alias, stdout.String())
		}
		if stderr.Len() == 0 {
			t.Errorf("runInfo(%q) gave no error", test.alias)
		}
	}
}

func TestInfoJSONReportsInvalidAndUnresolvableAliasesAsAFailureEnvelope(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	configuration := "Host refused\n  HostName refused.internal\nMatch exec true\n  Port 2200\n"
	if err := os.WriteFile(filepath.Join(home, ".ssh", "config"), []byte(configuration), 0o600); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		alias string
		code  int
		kind  string
	}{
		{alias: "-option", code: 2, kind: "invalid_alias"},
		{alias: "refused", code: 1, kind: "unresolvable_target"},
	} {
		var stdout, stderr strings.Builder
		if code := runInfo(test.alias, home, true, &stdout, &stderr); code != test.code {
			t.Errorf("runInfo(%q) = %d, want %d", test.alias, code, test.code)
		}
		if failure := decodeCommandFailure(t, stdout.String()); failure.Kind != test.kind || failure.Retryable {
			t.Errorf("runInfo(%q) failure = %+v, want kind %q", test.alias, failure, test.kind)
		}
		if stderr.Len() != 0 {
			t.Errorf("runInfo(%q) also wrote stderr %q", test.alias, stderr.String())
		}
	}
}
