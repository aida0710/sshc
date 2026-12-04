//go:build linux || darwin

package claudecode_test

import (
	"bufio"
	"os/exec"
	"testing"

	"sshc/internal/claudecode"
)

// startProgram は、環境変数を environment だけにしたシェルを動かし、そのプロセスの番号を返す。テストが終わると止める。
//
// exec の途中では、カーネルが新しいプログラムの環境変数の場所をまだ決めておらず、空に見える。シェルが1行書くのを
// 待って、起動し終えてから返す。シェルは組み込みの read で止まり、ほかのプログラムを exec しない。
func startProgram(t *testing.T, environment ...string) int {
	t.Helper()
	shell, err := exec.LookPath("sh")
	if err != nil {
		t.Skipf("sh was not found; this machine cannot start a program to read: %v", err)
	}
	command := exec.Command(shell, "-c", "echo started; read -r line")
	command.Env = environment
	stdin, err := command.StdinPipe()
	if err != nil {
		t.Fatal(err)
	}
	stdout, err := command.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = stdin.Close()
		_ = command.Process.Kill()
		_ = command.Wait()
	})
	if started, err := bufio.NewReader(stdout).ReadString('\n'); err != nil || started != "started\n" {
		t.Fatalf("the shell wrote %q, %v before it was ready", started, err)
	}
	return command.Process.Pid
}

func TestProcessConfigDirectoryIsTheFolderThatProcessWasGiven(t *testing.T) {
	// エンジンには、Claude Code と違うフォルダを渡しておく。
	t.Setenv("CLAUDE_CONFIG_DIR", "/dunlin/claude")
	t.Setenv("HOME", "/home/mirage")
	cases := []struct {
		name        string
		environment []string
		want        string
	}{
		{"the folder given to the process wins over the engine's", []string{"PELICAN_TOKEN=not-for-sshc", "CLAUDE_CONFIG_DIR=/pelican/claude"}, "/pelican/claude"},
		{"without the variable the process uses ~/.claude", []string{"CLAUDE_CONFIG_DIR_BACKUP=/pelican/backup"}, "/home/mirage/.claude"},
		{"an empty value is the same as no value", []string{"CLAUDE_CONFIG_DIR="}, "/home/mirage/.claude"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := claudecode.ProcessConfigDirectory(startProgram(t, c.environment...))
			if err != nil || got != c.want {
				t.Fatalf("ProcessConfigDirectory() = %q, %v, want %q", got, err, c.want)
			}
		})
	}
}

func TestProcessConfigDirectoryIsUnknownForARelativeFolder(t *testing.T) {
	// 相対の場所は Claude Code の起動したときの作業フォルダから数えるので、エンジンの場所から数えて読み違えない。
	if got, err := claudecode.ProcessConfigDirectory(startProgram(t, "CLAUDE_CONFIG_DIR=pelican/claude")); err == nil {
		t.Fatalf("ProcessConfigDirectory() = %q, want an error", got)
	}
}

func TestProcessConfigDirectoryIsTheEngineFolderWhenTheProcessCannotBeRead(t *testing.T) {
	t.Setenv("CLAUDE_CONFIG_DIR", "/dunlin/claude")
	finished := exec.Command("true")
	if err := finished.Run(); err != nil {
		t.Skipf("true could not run: %v", err)
	}
	got, err := claudecode.ProcessConfigDirectory(finished.Process.Pid)
	if err != nil || got != "/dunlin/claude" {
		t.Fatalf("ProcessConfigDirectory() of a finished process = %q, %v, want the engine's folder", got, err)
	}
}
