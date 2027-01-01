package config

import (
	"fmt"
	"slices"
	"testing"
)

// knowsOnlySSHService は、ssh だけをサービスの名前とする。テストの結果を、マシンの /etc/services で変えないためである。
func knowsOnlySSHService(name string) bool { return name == "ssh" }

// OpenSSH が値を読めずに止まる行と、読める行である。どちらも `ssh -G`（OpenSSH 9.6p1 と 10.2p1）で確かめた。
func TestResolveReportsTheValuesOpenSSHStopsAt(t *testing.T) {
	const invalid, missing = "invalid_value", "directive_without_argument"
	for line, want := range map[string]string{
		`Port abc`: invalid, `Port=abc`: invalid, `Port "abc"`: invalid, `port abc # later`: invalid, `Port 22#x`: invalid,
		`Port 0`: invalid, `Port 65536`: invalid, `Port -22`: invalid, `Port 22,23`: invalid, `Port "22 "`: invalid,
		`Port ""`: missing, `Port # later`: missing,
		`Port 22`: "", `Port = 65535`: "", `Port '22'`: "", `Port 0022 # later`: "", `Port +22`: "", `Port " 22"`: "", `Port ssh`: "",

		`ServerAliveCountMax three`: invalid, `ServerAliveCountMax 3s`: invalid, `ConnectionAttempts -1`: invalid,
		`NumberOfPasswordPrompts none`: invalid, `CanonicalizeMaxDots 1.5`: invalid, `ConnectionAttempts 99999999999`: invalid,
		`ServerAliveCountMax 0`: "", `ConnectionAttempts +3`: "", `NumberOfPasswordPrompts 007`: "",

		`ConnectTimeout soon`: invalid, `ConnectTimeout 5x`: invalid, `ServerAliveInterval no`: invalid, `ForwardX11Timeout 1.5`: invalid,
		`ConnectTimeout None`: invalid, `ConnectTimeout -5`: invalid, `ConnectTimeout ""`: missing,
		`ConnectTimeout 10`: "", `ConnectTimeout none`: "", `ServerAliveInterval 1h30m`: "", `ServerAliveInterval 5M`: "", `ForwardX11Timeout 1h30`: "",

		`BatchMode on`: invalid, `IdentitiesOnly 1`: invalid, `ForwardX11 maybe`: invalid, `BatchMode "yes "`: invalid, `TCPKeepAlive # later`: missing,
		`BatchMode YES`: "", `IdentitiesOnly=no`: "", `ForwardX11 true # later`: "",
	} {
		t.Run(line, func(t *testing.T) {
			resolver := resolverFor(map[string]string{testConfig: "Host dunlin\n  " + line + "\n"})
			resolver.IsServiceName = knowsOnlySSHService

			got := diagnosticsOf(t, resolver)

			var expected []string
			if want != "" {
				expected = []string{want + ":2"}
			}
			if !slices.Equal(got, expected) {
				t.Errorf("diagnostics = %q, want %q", got, expected)
			}
		})
	}
}

// 止まるかを言い切れない値は知らせない。9.6p1 は読むが 10.2p1 は止まる時間、バージョンで語が増える項目、ビルドの選び方で
// 読み飛ばされる項目、値の後ろの余分な引数である。
func TestResolveDoesNotReportAValueThatSomeOpenSSHReads(t *testing.T) {
	for _, line := range []string{
		`ConnectTimeout " 5"`, `ConnectTimeout +5`, `ServerAliveInterval "1h 30m"`,
		`StrictHostKeyChecking later`, `ControlPersist later`, `GSSAPIAuthentication later`, `Port 22 23`,
	} {
		t.Run(line, func(t *testing.T) {
			if got := diagnosticsOf(t, resolverFor(map[string]string{testConfig: line + "\n"})); len(got) != 0 {
				t.Errorf("diagnostics = %q, want none", got)
			}
		})
	}
}

func TestResolveDoesNotReportANamedPortWithoutAWayToLookServicesUp(t *testing.T) {
	if got := diagnosticsOf(t, resolverFor(map[string]string{testConfig: "Port abc\n"})); len(got) != 0 {
		t.Errorf("diagnostics = %q, want none", got)
	}
}

// OpenSSH は、IgnoreUnknown に入れたキーワードでも、知っているものなら値を読んで止まる。
func TestResolveReportsAValueOfAKnownKeywordNamedByIgnoreUnknown(t *testing.T) {
	got := diagnosticsOf(t, resolverFor(map[string]string{testConfig: "IgnoreUnknown *\nBatchMode on\n"}))
	if want := []string{"invalid_value:2"}; !slices.Equal(got, want) {
		t.Errorf("diagnostics = %q, want %q", got, want)
	}
}

// diagnosticsOf は、resolver が testConfig を読んで知らせた診断を「コード:行」で返す。Detail には、値が
// シークレットかもしれないので、キーワードだけが入る。
func diagnosticsOf(t *testing.T, resolver Resolver) []string {
	t.Helper()
	graph, err := resolver.Resolve(testConfig)
	if err != nil {
		t.Fatal(err)
	}
	var found []string
	for _, diagnostic := range graph.Diagnostics {
		if keyword := graph.Nodes[testConfig].File.Lines[diagnostic.Line-1].Keyword; diagnostic.Detail != keyword {
			t.Errorf("detail = %q, want only the keyword %q", diagnostic.Detail, keyword)
		}
		// 重くすると、この行を直すまで、ほかの接続先の保存も断ることになる。
		if diagnostic.Severity != SeverityWarning {
			t.Errorf("severity = %d, want a warning", diagnostic.Severity)
		}
		found = append(found, fmt.Sprintf("%s:%d", diagnostic.Code, diagnostic.Line))
	}
	return found
}
