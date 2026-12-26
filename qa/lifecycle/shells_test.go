//go:build lifecycle_qa

package lifecycle

import (
	"strings"
	"testing"
)

// openShellInService は、サービスのエンジンでローカルのシェルを開き、出力を残し、裏で動くプログラムを1つ始める。
// セッションの ID と2つの PID を、あとの観測のためにファイルに書く。ターミナルを開くには Vault が要るので、パスワードなしの
// ものを作る。sshc vault create は TTY からだけ読むので、script(1) の TTY で空の行を渡す。
const openShellInService = `
(for line in password confirmation; do sleep 0.7; echo; done) | script -qec 'sshc vault create' /dev/null >/dev/null
rm -f ~/shell.id ~/shell.pid ~/background.pid ~/answer
sshc terminal create shell --workspace default --json | sed -n 's/.*"id": *"\([^"]*\)".*/\1/p' | head -1 > ~/shell.id
[ -s ~/shell.id ] || { echo "no shell was created"; exit 1; }
sshc terminal send "$(cat ~/shell.id)" --text 'echo earlier-$((40+2)); echo $$ > ~/shell.pid; nohup sleep 900 >/dev/null 2>&1 & echo $! > ~/background.pid' >/dev/null
for attempt in $(seq 1 100); do [ -s ~/background.pid ] && break; sleep 0.1; done
[ -s ~/background.pid ] || { echo "the shell did not run the command"; exit 1; }
# エンジンが動いているあいだの記録は、数秒おきに書く。強制終了の試験が、書く前に当たらないようにする。
sleep 6`

// waitForSettledService は、サービスが起動し直し終えるか、止まり終えるまで待つ。
const waitForSettledService = `
for attempt in $(seq 1 150); do
  case "$(systemctl --user show sshc -p ActiveState --value)" in
    active) sshc status >/dev/null 2>&1 && break ;;
    inactive|failed) break ;;
  esac
  sleep 0.2
done; true`

// shellFate は、操作のあとの、ローカルのシェルの様子である。
type shellFate struct {
	// shell は、シェルのプロセスが同じ PID で残っているかである。
	shell bool
	// answers は、同じ ID のセッションに打ち込んだ文を、そのシェルが実行するかである。
	answers bool
	// earlierOutput は、操作の前の出力を、同じセッションから読めるかである。
	earlierOutput bool
	// background は、シェルから裏で始めたプログラム（nohup）が残っているかである。
	background bool
	// reopenable は、開き直しの申し出に残っているセッションの数である。エンジンが動いていなければ見ない。
	reopenable string
}

func observeShell(t *testing.T, m machine) shellFate {
	t.Helper()
	fields := strings.Fields(m.must(t, `
runs() { [ -d "/proc/$(cat "$1")" ] && ! grep -q '^State:.Z' "/proc/$(cat "$1")/status" && echo true || echo false; }
shell=$(runs ~/shell.pid); background=$(runs ~/background.pid)
answers=false; earlier=false; reopenable=-
if sshc status >/dev/null 2>&1; then
  id=$(cat ~/shell.id)
  if sshc terminal send "$id" --text 'echo $$ > ~/answer' >/dev/null 2>&1; then
    for attempt in $(seq 1 30); do [ -s ~/answer ] && break; sleep 0.1; done
    [ "$(cat ~/answer 2>/dev/null)" = "$(cat ~/shell.pid)" ] && answers=true
  fi
  sshc terminal read "$id" 2>/dev/null | grep -q earlier-42 && earlier=true
  reopenable=$(sshc terminal restore --list --json | grep -c '"kind"')
fi
echo "$shell $answers $earlier $background $reopenable"`))
	if len(fields) != 5 {
		t.Fatalf("observation = %q", fields)
	}
	return shellFate{
		shell: fields[0] == "true", answers: fields[1] == "true", earlierOutput: fields[2] == "true",
		background: fields[3] == "true", reopenable: fields[4],
	}
}

var (
	// handedOver は、起動し直したサービスのシェルである。何も終わらず、出力も続く。
	handedOver = shellFate{shell: true, answers: true, earlierOutput: true, background: true, reopenable: "0"}
	// adoptedAfterKill は、強制終了したエンジンのシェルである。出力はエンジンのメモリにだけあったので戻らない。
	adoptedAfterKill = shellFate{shell: true, answers: true, background: true, reopenable: "0"}
	// endedAndStopped は、止まったサービスのシェルである。
	endedAndStopped = shellFate{reopenable: "-"}
	// endedAndStartedAgain は、止まってから、また起動したサービスのシェルである。開き直しを申し出る。
	endedAndStartedAgain = shellFate{reopenable: "1"}
)

// shellScenario は、ローカルのシェルを開いたサービスへの操作と、期待する結果である。実行した結果を見る前に、設計から書いた。
//
// 決まりは次のとおり。
//   - 起動し直すときは、どの入口からでもシェルを残す
//   - エンジンが強制終了しても、シェルは残る。それまでの出力は戻らない
//   - 止めるときは、シェルと、シェルから始めたプログラムを、裏で動くものも含めてすべて終わらせる
//   - シェルを残せない以前の形の unit からは、起動し直すときにシェルを終わらせ、次からは残す
type shellScenario struct {
	name string
	// unit は、登録しておく unit である。空なら、今の sshc service install で登録する。
	unit      string
	operation string
	want      shellFate
}

var shellScenarios = []shellScenario{
	{name: "sshc restart", operation: `sshc restart --yes`, want: handedOver},
	{name: "sshc service restart", operation: `sshc service restart --yes`, want: handedOver},
	{name: "sshc update のあとの再起動", operation: `SSHC_UPDATE_SERVICE_RESTART=` + managedExecutable + ` sshc update --yes`, want: handedOver},
	{name: "systemctl restart", operation: `systemctl --user restart sshc`, want: handedOver},
	{name: "systemctl try-restart", operation: `systemctl --user try-restart sshc`, want: handedOver},
	{name: "unit を読み直してからの再起動", operation: `systemctl --user daemon-reload; systemctl --user restart sshc`, want: handedOver},
	{name: "続けて2回の再起動", operation: `sshc restart --yes && sshc restart --yes`, want: handedOver},
	{name: "エンジンの強制終了", operation: `kill -KILL "$(systemctl --user show sshc -p MainPID --value)"; sleep 1`, want: adoptedAfterKill},
	{name: "sshc stop", operation: `sshc stop; ` + waitForUnitInactive, want: endedAndStopped},
	{name: "systemctl stop", operation: `systemctl --user stop sshc`, want: endedAndStopped},
	{name: "sshc service disable", operation: `sshc service disable --yes`, want: endedAndStopped},
	{name: "止めてから起動", operation: `sshc stop; ` + waitForUnitInactive + `; sshc open --no-browser`, want: endedAndStartedAgain},
	{name: "sshc service install", operation: `sshc service install --yes`, want: endedAndStartedAgain},
	{name: "v0.95.1 の形の unit で sshc restart", unit: unitWrittenByV095, operation: `sshc restart --yes`, want: endedAndStartedAgain},
}

func TestLocalShellsOutliveARestartAndEndWithAStop(t *testing.T) {
	m := qaMachine(t)
	installSSHC(t, m)
	t.Cleanup(func() { resetMachine(t, m) })
	for _, scenario := range shellScenarios {
		t.Run(scenario.name, func(t *testing.T) {
			resetMachine(t, m)
			startServiceWithUnit(t, m, scenario.unit)
			m.must(t, openShellInService)
			done := m.tester(t, scenario.operation+"\n"+waitForSettledService)
			if got := observeShell(t, m); got != scenario.want {
				t.Errorf("the shell after the operation = %+v, want %+v\noutput:\n%s\nlog:\n%s", got, scenario.want, done.output, serviceLog(t, m))
			}
		})
	}
}

// TestAProgramLeftByAKilledStopEndsWithTheNextEngine は、停止の途中でエンジンが強制終了され、シェルから裏で始めた
// プログラムが残っても、次に起動したエンジンが止めることを確かめる。
func TestAProgramLeftByAKilledStopEndsWithTheNextEngine(t *testing.T) {
	m := qaMachine(t)
	installSSHC(t, m)
	t.Cleanup(func() { resetMachine(t, m) })
	resetMachine(t, m)
	startServiceWithUnit(t, m, "")
	m.must(t, openShellInService)
	// 停止の合図を SIGKILL に替えて、停止の処理を通らずに終わるエンジンを作る。
	m.must(t, `mkdir -p `+unitPath+`.d && printf '[Service]\nKillSignal=SIGKILL\n' > `+unitPath+`.d/kill.conf
systemctl --user daemon-reload && systemctl --user stop sshc; true`)
	if left := observeShell(t, m); !left.background || left.answers {
		t.Fatalf("after the stop was killed = %+v, want only the background program left", left)
	}
	m.must(t, `systemctl --user reset-failed sshc 2>/dev/null; systemctl --user start sshc; `+waitForEngine)
	if after := observeShell(t, m); after.shell || after.background {
		t.Fatalf("after the next start = %+v, want nothing left\nlog:\n%s", after, serviceLog(t, m))
	}
}

// startServiceWithUnit は、unit を登録してエンジンを起動する。unit が空なら、今の sshc service install で登録する。
func startServiceWithUnit(t *testing.T, m machine, unit string) {
	t.Helper()
	if unit == "" {
		m.must(t, installService)
		return
	}
	writeUnit(t, m, unit)
	m.must(t, `systemctl --user enable sshc >/dev/null 2>&1; systemctl --user start sshc; `+waitForEngine)
}

// serviceLog は、エンジンのログの終わりを返す。期待と違ったときに、原因を読むために使う。
func serviceLog(t *testing.T, m machine) string {
	t.Helper()
	return m.root(t, `journalctl -n 40 --no-pager -o cat _SYSTEMD_USER_UNIT=sshc.service 2>&1`).output
}
