package claudecode

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

// 出力は、OpenSSH 10.2p1 の Linux の接続先で、対話のシェルを開いた接続の上の exec のチャンネルからこの
// スクリプトを動かして取った（testdata/remote_foreground）。シェルと偽の Claude Code の環境変数は、env -i で
// 架空の値にしてある。
func readProbeOutput(t *testing.T, name string) []byte {
	t.Helper()
	output, err := os.ReadFile(filepath.Join("testdata", "remote_foreground", name))
	if err != nil {
		t.Fatal(err)
	}
	return output
}

func TestProbeGivesEveryProcessOfTheForegroundGroupOfTheShell(t *testing.T) {
	// シェル（3788933）の前面で、ラッパー（3789510）が Claude Code に見立てた子（3789512）を動かしている。
	foreground, err := parseForegroundProbe(readProbeOutput(t, "claude-code-started-by-a-wrapper.bin"))
	if err != nil {
		t.Fatal(err)
	}
	want := remoteForeground{shell: 3788933, group: 3789510, processes: []remoteProcess{
		{process: RunningProcess{ID: 3789510, StartMark: "46486311"}, configDirectory: "/srv/pelican/claude", cacheDirectory: "/srv/pelican/cache"},
		{process: RunningProcess{ID: 3789512, StartMark: "46486312"}, configDirectory: "/srv/pelican/claude", cacheDirectory: "/srv/pelican/cache"},
	}}
	if !reflect.DeepEqual(foreground, want) {
		t.Fatalf("foreground = %+v, want %+v", foreground, want)
	}
}

func TestAnEnvironmentValueWithANewlineDoesNotBecomeAnotherVariable(t *testing.T) {
	// BusyBox の grep -z は、値の中の改行の後ろも行の始まりと見なし、NOTE=a<改行>HOME=/evil を1項目として出す。
	output := readProbeOutput(t, "claude-code-read-with-busybox-grep.bin")
	if !bytes.Contains(output, []byte("NOTE=a\nHOME=/evil")) {
		t.Fatal("the output does not have the value with a newline it was taken to check")
	}
	foreground, err := parseForegroundProbe(output)
	if err != nil {
		t.Fatal(err)
	}
	for _, process := range foreground.processes {
		if process.configDirectory != "/srv/pelican/claude" || process.cacheDirectory != "/srv/pelican/cache" {
			t.Fatalf("process = %+v", process)
		}
	}
}

func TestShellAtThePromptIsTheOnlyProcessOfItsForegroundGroup(t *testing.T) {
	foreground, err := parseForegroundProbe(readProbeOutput(t, "shell-at-the-prompt.bin"))
	if err != nil {
		t.Fatal(err)
	}
	want := remoteForeground{shell: 3788933, group: 3788933, processes: []remoteProcess{
		{process: RunningProcess{ID: 3788933, StartMark: "46485400"}, configDirectory: "/home/r100/.claude", cacheDirectory: "/home/r100/.cache"},
	}}
	if !reflect.DeepEqual(foreground, want) {
		t.Fatalf("foreground = %+v, want %+v", foreground, want)
	}
}

func TestScriptLeftUnderAnotherShellCannotTellTheShellOfTheConnection(t *testing.T) {
	// ログインシェルがコマンドを exec しないと、スクリプトの親は接続ごとのサーバーのプロセスでなくなり、PTY を持つ
	// 兄弟が見つからない。推測せずに読めないと答える。
	if _, err := parseForegroundProbe(readProbeOutput(t, "script-not-a-child-of-the-connection.bin")); !errors.Is(err, errShellUnknown) {
		t.Fatalf("err = %v, want errShellUnknown", err)
	}
}

func TestHostWithoutAProcFolderIsNotRead(t *testing.T) {
	// macOS などの /proc の無い接続先。
	if _, err := parseForegroundProbe([]byte("sshc-foreground-probe\x00no-proc\x00")); !errors.Is(err, errNoProcFolder) {
		t.Fatalf("err = %v, want errNoProcFolder", err)
	}
}

func TestLinesTheLoginShellPrintsBeforeTheScriptAreSkipped(t *testing.T) {
	output := append([]byte("Welcome to pelican\n"), readProbeOutput(t, "shell-at-the-prompt.bin")...)
	if foreground, err := parseForegroundProbe(output); err != nil || foreground.shell != 3788933 {
		t.Fatalf("foreground = %+v, %v", foreground, err)
	}
}

func TestOutputCutOffBeforeItsEndIsNotRead(t *testing.T) {
	output := readProbeOutput(t, "claude-code-started-by-a-wrapper.bin")
	cut := output[:bytes.LastIndex(output, []byte("end\x00"))]
	if _, err := parseForegroundProbe(cut); !errors.Is(err, errMalformedProbe) {
		t.Fatalf("err = %v, want errMalformedProbe", err)
	}
	if _, err := parseForegroundProbe([]byte("bash: sh: command not found\n")); !errors.Is(err, errMalformedProbe) {
		t.Fatalf("err for output without the script = %v, want errMalformedProbe", err)
	}
}

func TestFoldersAreUnknownWithoutAnAbsoluteValue(t *testing.T) {
	process := func(environment ...string) remoteProcess {
		t.Helper()
		output := "sshc-foreground-probe\x00shells\x001\x00shell\x00100\x00200\x00process\x00200\x00300\x00"
		for _, variable := range environment {
			output += variable + "\x00"
		}
		foreground, err := parseForegroundProbe([]byte(output + "end\x00"))
		if err != nil || len(foreground.processes) != 1 {
			t.Fatalf("foreground = %+v, %v", foreground, err)
		}
		return foreground.processes[0]
	}
	if got := process("CLAUDE_CONFIG_DIR=pelican/claude", "HOME=/home/r100"); got.configDirectory != "" {
		t.Fatalf("config folder for a relative CLAUDE_CONFIG_DIR = %q, want unknown", got.configDirectory)
	}
	if got := process("XDG_CACHE_HOME=cache", "HOME=/home/r100"); got.cacheDirectory != "/home/r100/.cache" {
		t.Fatalf("cache folder for a relative XDG_CACHE_HOME = %q, want the one in HOME", got.cacheDirectory)
	}
	if got := process(); got.configDirectory != "" || got.cacheDirectory != "" {
		t.Fatalf("folders without HOME = %+v, want unknown", got)
	}
	// 同じ名前が2つあれば、getenv と同じく前のものを使う。
	if got := process("HOME=/home/r100", "HOME=/home/mirage"); got.configDirectory != "/home/r100/.claude" {
		t.Fatalf("config folder = %q, want the first HOME", got.configDirectory)
	}
}
