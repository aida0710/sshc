//go:build windows

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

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

// start を呼ぶ cmd.exe は、PATH から探さず絶対パスで起動する。PATH の手前に別のユーザーが
// 書けるフォルダがあると、名前だけの cmd はそこに置かれたものになる。
func TestTheURLThatSshcIssuesIsOpenedWithStartOfTheCmdAtAnAbsolutePath(t *testing.T) {
	url := "http://127.0.0.1:61000/#bootstrap=Ab-_9zZ"
	name, args := browserCommand(url)
	if !filepath.IsAbs(name) || !strings.EqualFold(filepath.Base(name), "cmd.exe") || len(args) == 0 || args[len(args)-1] != url {
		t.Fatalf("browserCommand(%q) = %q %q", url, name, args)
	}
	if _, err := os.Stat(name); err != nil {
		t.Fatalf("the cmd.exe that opens the browser does not exist: %v", err)
	}
}
