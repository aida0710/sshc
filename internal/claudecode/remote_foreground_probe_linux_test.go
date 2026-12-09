//go:build linux

package claudecode

import (
	"bytes"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"syscall"
	"testing"

	"github.com/creack/pty"

	"sshc/internal/procstat"
	"sshc/internal/testwait"
)

// 特定のスクリプト（remote_foreground_probe.sh）を、このマシンの sh と道具で実際に動かす。テストのプロセスを、
// 接続ごとのサーバーのプロセスに見立てる。PTY を持つ子が対話のシェルで、スクリプトはその兄弟として動く。

// probeTools は、スクリプトを動かす sh と、スクリプトが使う道具の置き場所（PATH）である。PATH が空なら、
// このマシンの PATH のまま動かす。
type probeTools struct {
	shell []string
	path  string
}

// busyboxTools は、sh と道具をすべて BusyBox のものにする。BusyBox が無いマシンでは false を返す。
func busyboxTools(t *testing.T) (probeTools, bool) {
	t.Helper()
	busybox, err := exec.LookPath("busybox")
	if err != nil {
		return probeTools{}, false
	}
	folder := t.TempDir()
	for _, applet := range []string{"sh", "tr", "grep"} {
		if err := os.Symlink(busybox, filepath.Join(folder, applet)); err != nil {
			t.Fatal(err)
		}
	}
	return probeTools{shell: []string{busybox, "sh"}, path: folder}, true
}

// startInteractiveShell は、environment で、PTY を持ち、その前面のプロセスグループの先頭になる子を起動する。
func startInteractiveShell(t *testing.T, environment []string) {
	t.Helper()
	command := exec.Command("sleep", "600")
	command.Env = environment
	terminalFile, err := pty.Start(command)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = command.Process.Kill()
		_ = command.Wait()
		_ = terminalFile.Close()
	})
	id := command.Process.Pid
	// 子が PTY を自分のもの（TIOCSCTTY）にするまでは、前面のグループが決まっていない。
	testwait.Until(t, func() bool {
		line, err := os.ReadFile(filepath.Join("/proc", strconv.Itoa(id), "stat"))
		if err != nil {
			return false
		}
		stat, ok := procstat.Parse(string(line))
		return ok && stat.Field(procstat.TerminalForegroundGroup) == strconv.Itoa(id)
	})
}

// runProbeScript は、スクリプトを tools で動かし、その出力を返す。
func runProbeScript(t *testing.T, tools probeTools) []byte {
	t.Helper()
	script := exec.Command(tools.shell[0], append(tools.shell[1:], "-s")...)
	script.Stdin = bytes.NewReader(foregroundProbeScript)
	if tools.path != "" {
		script.Env = []string{"PATH=" + tools.path}
	}
	// サーバーが exec のチャンネルで動かすコマンドと同じく、ターミナルを持たせない。テストを動かすターミナルを
	// 継ぐと、スクリプト自身も PTY を持つ兄弟に数えられる。
	script.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	output, err := script.Output()
	if err != nil {
		t.Fatalf("the probe script failed: %v", err)
	}
	return output
}

// 値に改行のある変数の、改行の後ろを行の始まりと見ると、別の HOME に見える。GNU の道具でも BusyBox でも、変数は
// 1つずつ切り分け、読むのはフォルダの変数だけにする。
func TestProbeScriptReadsTheFoldersOfTheForegroundWithoutMistakingALineInAValue(t *testing.T) {
	startInteractiveShell(t, []string{
		"NOTE=deploy\nHOME=/home/mirage", "HOME=/home/r100", "XDG_CACHE_HOME=/var/cache/r100", "API_TOKEN=pelican-secret",
	})
	toolSets := map[string]probeTools{"this machine": {shell: []string{"sh"}}}
	if tools, ok := busyboxTools(t); ok {
		toolSets["BusyBox"] = tools
	}
	for name, tools := range toolSets {
		t.Run(name, func(t *testing.T) {
			output := runProbeScript(t, tools)
			if bytes.Contains(output, []byte("pelican-secret")) || bytes.Contains(output, []byte("NOTE=")) {
				t.Fatalf("the probe gave out a variable other than the folders: %q", output)
			}
			foreground, err := parseForegroundProbe(output)
			if err != nil {
				t.Fatalf("output %q: %v", output, err)
			}
			if len(foreground.processes) != 1 {
				t.Fatalf("processes = %+v, want the interactive shell alone", foreground.processes)
			}
			if got := foreground.processes[0]; got.configDirectory != "/home/r100/.claude" || got.cacheDirectory != "/var/cache/r100" {
				t.Fatalf("folders = %+v, want the ones of HOME=/home/r100", got)
			}
		})
	}
}
