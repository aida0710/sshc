//go:build windows

package main

import "testing"

// cmd.exe はコマンドラインの & | ^ " % などをコマンドの区切りや展開として読む。そうした文字を含む URL を
// cmd /c start に渡すと、URL の一部がコマンドとして走りうるので、ブラウザを開かずに URL を出力に残す。
func TestAURLWithCharactersThatCmdReadsIsNotHandedToCmd(t *testing.T) {
	for _, url := range []string{
		"http://127.0.0.1:61000/#bootstrap=abc&calc",
		"http://127.0.0.1:61000/#bootstrap=abc|calc",
		"http://127.0.0.1:61000/#bootstrap=abc^&calc",
		"http://127.0.0.1:61000/#bootstrap=%PATH%",
		`http://127.0.0.1:61000/#bootstrap="abc`,
		"http://127.0.0.1:61000/#bootstrap=abc!x!",
		"http://127.0.0.1:61000/#bootstrap=abc(x)",
		"http://127.0.0.1:61000/#bootstrap=a b",
	} {
		if name, args := browserCommand(url); name != "" {
			t.Errorf("browserCommand(%q) = %q %q, want no command", url, name, args)
		}
	}
}

func TestTheURLThatSshcIssuesIsOpenedWithStart(t *testing.T) {
	url := "http://127.0.0.1:61000/#bootstrap=Ab-_9zZ"
	name, args := browserCommand(url)
	if name != "cmd" || len(args) == 0 || args[len(args)-1] != url {
		t.Fatalf("browserCommand(%q) = %q %q", url, name, args)
	}
}
