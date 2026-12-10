//go:build lifecycle_qa

package lifecycle

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

// commandLimit は、マシンの中のコマンドひとつを待つ上限である。unit の停止を待つ操作は、systemd が
// 残ったプロセスを SIGKILL するまで（以前の形の unit では 90 秒）かかるので、それより長くする。
const commandLimit = 3 * time.Minute

// machine は、systemd が動いているコンテナである。make qa-lifecycle が起動して、名前を環境変数で渡す。
type machine struct {
	container string
}

// testerEnvironment は、tester のユーザーの systemd に届くシェルの環境である。SSH でログインした
// シェルと同じものを渡す。
var testerEnvironment = []string{
	"HOME=/home/tester", "XDG_RUNTIME_DIR=/run/user/1001",
	"DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/1001/bus",
	"PATH=/home/tester/.local/bin:/usr/bin:/bin",
}

func qaMachine(t *testing.T) machine {
	t.Helper()
	container := os.Getenv("SSHC_QA_CONTAINER")
	if container == "" {
		t.Skip("run this with make qa-lifecycle, which starts the machine and sets SSHC_QA_CONTAINER")
	}
	return machine{container: container}
}

// result は、マシンの中で走らせたコマンドの結果である。
type result struct {
	code   int
	output string
}

// tester は、script を tester のシェルで走らせる。
func (m machine) tester(t *testing.T, script string) result {
	t.Helper()
	arguments := []string{"exec", "-u", "tester", "-w", "/home/tester"}
	for _, entry := range testerEnvironment {
		arguments = append(arguments, "-e", entry)
	}
	return m.exec(t, append(arguments, m.container, "bash", "-c", script))
}

// root は、script を root のシェルで走らせる。unit の cgroup にプロセスを入れるような、tester には
// できない準備に使う。
func (m machine) root(t *testing.T, script string) result {
	t.Helper()
	return m.exec(t, []string{"exec", m.container, "bash", "-c", script})
}

func (m machine) exec(t *testing.T, arguments []string) result {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), commandLimit)
	defer cancel()
	var output bytes.Buffer
	command := exec.CommandContext(ctx, "docker", arguments...)
	command.Stdout, command.Stderr = &output, &output
	err := command.Run()
	var exited *exec.ExitError
	switch {
	case err == nil:
		return result{output: output.String()}
	case errors.As(err, &exited):
		return result{code: exited.ExitCode(), output: output.String()}
	}
	t.Fatalf("docker %s: %v\n%s", strings.Join(arguments, " "), err, output.String())
	return result{}
}

// must は、準備の script が失敗したら試験を止める。
func (m machine) must(t *testing.T, script string) string {
	t.Helper()
	done := m.tester(t, script)
	if done.code != 0 {
		t.Fatalf("setup failed (%d): %s\n%s", done.code, script, done.output)
	}
	return done.output
}
