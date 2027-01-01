package effective_test

import (
	"reflect"
	"testing"

	"sshc/internal/effective"
)

// 確認なしにコマンドが走らないように、接続で実行する踏み台の ProxyCommand も挙げる。手前の踏み台を通って接続する踏み台の
// ProxyCommand は実行しないので、挙げない。
func TestScanForConnectionListsTheProxyCommandOfTheFirstJumpHost(t *testing.T) {
	const jumpHosts = "Host pelican\n\tProxyCommand reach pelican\n" +
		"Host dunlin\n\tProxyCommand reach dunlin\n" +
		"Host mirage\n\tProxyJump pelican\n" +
		"Host direct\n\tProxyCommand none\n"
	for _, test := range []struct {
		name     string
		settings string
		want     []string
	}{
		{"one jump host", "ProxyJump pelican", []string{"reach pelican"}},
		{"only the first of a list", "ProxyJump pelican,dunlin", []string{"reach pelican"}},
		{"the first jump host of the first jump host", "ProxyJump mirage,dunlin", []string{"reach pelican"}},
		{"a jump host named by a token", "User pelican\n\tProxyJump %r", []string{"reach pelican"}},
		{"a jump host without a command", "ProxyJump direct", nil},
		{"a jump host that goes through itself", "ProxyJump r100", nil},
		{"no jump host", "ProxyCommand reach r100", []string{"reach r100"}},
	} {
		t.Run(test.name, func(t *testing.T) {
			graph := graphFor(t, map[string]string{testConfig: "Host r100\n\t" + test.settings + "\n" + jumpHosts})
			if got := proxyCommands(effective.ScanForConnection(graph, "r100", resolveFacts())); !reflect.DeepEqual(got, test.want) {
				t.Errorf("commands = %q, want %q", got, test.want)
			}
		})
	}
}

func TestScanForConnectionListsALineThatAppliesToTheJumpHostTooOnce(t *testing.T) {
	graph := graphFor(t, map[string]string{
		testConfig: "Host r100\n\tProxyJump pelican\nHost *\n\tProxyCommand reach %h\n",
	})

	report := effective.ScanForConnection(graph, "r100", resolveFacts())
	if got := proxyCommands(report); !reflect.DeepEqual(got, []string{"reach %h"}) {
		t.Fatalf("commands = %q, want the line once", got)
	}
	if directive := report.Directives[0]; directive.Path != testConfig || directive.Line != 4 || directive.Condition != "Host *" {
		t.Errorf("directive = %#v, want it located on line 4 of Host *", directive)
	}
}

func proxyCommands(report effective.Report) []string {
	var commands []string
	for _, directive := range report.Directives {
		if directive.Keyword == "ProxyCommand" {
			commands = append(commands, directive.Command)
		}
	}
	return commands
}
