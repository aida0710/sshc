//go:build lifecycle_qa

package lifecycle

import (
	"strings"
	"testing"
)

// managedExecutable は、install.sh が sshc を置く場所である。サービスには、ここの実行ファイルを登録する。
const managedExecutable = "/home/tester/.local/bin/sshc"

// unitPath は、sshc service install が unit を書く場所である。
const unitPath = "/home/tester/.config/systemd/user/sshc.service"

// unitWrittenByV085 は、v0.85.0 までの sshc service install が書いた unit である。KillMode が無いので、
// systemd は、残ったプロセスを TimeoutStopSec（90 秒）まで待つ。
const unitWrittenByV085 = `# Managed by sshc service install; schema=1
[Unit]
Description=sshc engine
After=default.target

[Service]
Type=simple
ExecStart="` + managedExecutable + `" engine
Restart=on-failure
SuccessExitStatus=130

[Install]
WantedBy=default.target
`

// unitWrittenByV095 は、v0.95.1 までの sshc service install が書いた unit である。エンジンが終わると、systemd が
// ターミナルのプログラムを SIGKILL する。
const unitWrittenByV095 = `# Managed by sshc service install; schema=1
[Unit]
Description=sshc engine
After=default.target

[Service]
Type=simple
ExecStart="` + managedExecutable + `" engine
Restart=on-failure
SuccessExitStatus=130
KillMode=mixed
TimeoutStopSec=44

[Install]
WantedBy=default.target
`

// handWrittenUnit は、ユーザーが自分で書いた unit である。sshc の印が無い。
const handWrittenUnit = `[Unit]
Description=my own sshc

[Service]
ExecStart=` + managedExecutable + ` engine
`

// shell の断片。どれも tester のシェルで走らせる。
const (
	// waitForEngine は、engine が状態を答えるまで待つ。
	waitForEngine = `for attempt in $(seq 1 100); do sshc status >/dev/null 2>&1 && break; sleep 0.2; done; sshc status >/dev/null`
	// stopEngineCleanly は、engine を止めて、unit が停止し終えるまで待つ。
	stopEngineCleanly   = `sshc stop >/dev/null 2>&1; ` + waitForUnitInactive
	waitForUnitInactive = `for attempt in $(seq 1 100); do [ "$(systemctl --user show sshc -p ActiveState --value)" = inactive ] && break; sleep 0.2; done`
	waitForUnitFailed   = `for attempt in $(seq 1 100); do [ "$(systemctl --user show sshc -p ActiveState --value)" = failed ] && break; sleep 0.2; done; [ "$(systemctl --user show sshc -p ActiveState --value)" = failed ]`
	waitForUnitStopping = `for attempt in $(seq 1 100); do [ "$(systemctl --user show sshc -p ActiveState --value)" = deactivating ] && break; sleep 0.1; done; [ "$(systemctl --user show sshc -p ActiveState --value)" = deactivating ]`
	installService      = `sshc service install --yes >/dev/null`
)

// resetMachine は、エンジン、サービスの登録、sshc の状態を消して、sshc を入れただけのマシンに戻す。
func resetMachine(t *testing.T, m machine) {
	t.Helper()
	m.tester(t, `
systemctl --user kill -s KILL sshc.service 2>/dev/null
systemctl --user disable --now sshc.service >/dev/null 2>&1
pkill -9 -u tester -x sshc
pkill -9 -u tester -x sleep
pkill -9 -u tester -x flock
rm -rf `+unitPath+` `+unitPath+`.d
systemctl --user daemon-reload
systemctl --user reset-failed sshc.service 2>/dev/null
rm -rf ~/.ssh/sshc
true`)
}

// writeUnit は、contents を unit として置き、systemd に読ませる。
func writeUnit(t *testing.T, m machine, contents string) {
	t.Helper()
	m.must(t, "mkdir -p ~/.config/systemd/user && cat > "+unitPath+" <<'UNIT'\n"+contents+"UNIT\nsystemctl --user daemon-reload")
}

// keepUnstoppableChildInService は、SIGTERM と SIGHUP を無視するプロセスを、unit の cgroup に入れる。
// ターミナルで動かした、終わらないプログラムの代わりである。
func keepUnstoppableChildInService(t *testing.T, m machine) {
	t.Helper()
	done := m.root(t, `
group=/sys/fs/cgroup$(runuser -u tester -- env XDG_RUNTIME_DIR=/run/user/1001 systemctl --user show sshc -p ControlGroup --value)
runuser -u tester -- setsid bash -c 'trap "" TERM HUP; exec sleep 900' >/dev/null 2>&1 &
sleep 0.5
echo "$(pgrep -u tester -n -x sleep)" > "$group/cgroup.procs"`)
	if done.code != 0 {
		t.Fatalf("put an unstoppable child in the service: %s", done.output)
	}
}

// state は、操作の前のマシンの状態ひとつである。
type state struct {
	name string
	// description は、報告に書く説明である。
	description string
	prepare     func(t *testing.T, m machine)
}

// states は、エンジンとサービスの登録の組み合わせである。どれも、sshc を入れただけのマシンから作る。
var states = []state{
	{name: "none", description: "サービス未登録、エンジン停止", prepare: func(*testing.T, machine) {}},
	{name: "background", description: "サービス未登録、バックグラウンドで稼働", prepare: func(t *testing.T, m machine) {
		m.must(t, `sshc open --no-browser >/dev/null`)
	}},
	{name: "foreground", description: "サービス未登録、sshc engine で稼働", prepare: func(t *testing.T, m machine) {
		m.must(t, `setsid sshc engine </dev/null >/dev/null 2>&1 & `+waitForEngine)
	}},
	{name: "service", description: "サービスで稼働", prepare: func(t *testing.T, m machine) {
		m.must(t, installService)
	}},
	{name: "serviceStopped", description: "サービス登録済み、sshc stop で停止", prepare: func(t *testing.T, m machine) {
		m.must(t, installService+"; "+stopEngineCleanly)
	}},
	{name: "serviceFailed", description: "サービス登録済み、起動の失敗で停止（failed）、エンジンなし", prepare: func(t *testing.T, m machine) {
		// engine.lock を別のプロセスが持っている間に起動させて、起動の失敗を作る。
		m.must(t, installService+"; "+stopEngineCleanly+`
(flock ~/.ssh/sshc/engine.lock sleep 30 >/dev/null 2>&1 &)
sleep 0.5
systemctl --user start sshc >/dev/null 2>&1
`+waitForUnitFailed+` || exit 1
pkill -9 -u tester -x flock; pkill -9 -u tester -x sleep; true`)
	}},
	{name: "outside", description: "サービス登録済み、エンジンはサービスの外で稼働（unit は failed）", prepare: func(t *testing.T, m machine) {
		m.must(t, installService+"; "+stopEngineCleanly+`
setsid sshc engine --background </dev/null >/dev/null 2>&1 &
`+waitForEngine+` || exit 1
systemctl --user start sshc >/dev/null 2>&1
`+waitForUnitFailed)
	}},
	{name: "oldUnitRunning", description: "v0.85.0 の形の定義、サービスで稼働", prepare: func(t *testing.T, m machine) {
		writeUnit(t, m, unitWrittenByV085)
		m.must(t, `systemctl --user enable sshc >/dev/null 2>&1; systemctl --user start sshc; `+waitForEngine)
	}},
	{name: "v095UnitRunning", description: "v0.95.1 の形の定義、サービスで稼働", prepare: func(t *testing.T, m machine) {
		writeUnit(t, m, unitWrittenByV095)
		m.must(t, `systemctl --user enable sshc >/dev/null 2>&1; systemctl --user start sshc; `+waitForEngine)
	}},
	{name: "oldUnitStopped", description: "v0.85.0 の形の定義、sshc stop で停止", prepare: func(t *testing.T, m machine) {
		writeUnit(t, m, unitWrittenByV085)
		m.must(t, `systemctl --user enable sshc >/dev/null 2>&1; systemctl --user start sshc; `+waitForEngine+"; "+stopEngineCleanly)
	}},
	{name: "oldUnitStopping", description: "v0.85.0 の形の定義、終わらない子プロセスが残って停止の途中（エンジンは終了済み）", prepare: func(t *testing.T, m machine) {
		writeUnit(t, m, unitWrittenByV085)
		m.must(t, `systemctl --user enable sshc >/dev/null 2>&1; systemctl --user start sshc; `+waitForEngine)
		keepUnstoppableChildInService(t, m)
		m.must(t, `systemctl --user stop --no-block sshc
`+waitForUnitStopping+` || exit 1
for attempt in $(seq 1 100); do pgrep -u tester -x sshc >/dev/null || break; sleep 0.1; done; ! pgrep -u tester -x sshc >/dev/null`)
	}},
	{name: "handWritten", description: "手書きの unit（sshc の印なし）、エンジン停止", prepare: func(t *testing.T, m machine) {
		writeUnit(t, m, handWrittenUnit)
	}},
	{name: "otherInstallation", description: "別の導入の実行ファイルを指す sshc の定義、エンジン停止", prepare: func(t *testing.T, m machine) {
		m.must(t, installService+"; "+stopEngineCleanly+`
sed -i 's|`+managedExecutable+`|/opt/other/sshc|' `+unitPath+`
systemctl --user daemon-reload`)
	}},
}

// observation は、操作のあとのマシンの状態である。
type observation struct {
	// owner は、engine を動かしているものである。service、outside（サービスの外）、none（動いていない）。
	owner string
	// unit は、systemd が答える unit の ActiveState である。unit が無いマシンでは inactive。
	unit string
	// definition は、unit の定義の種類である。none、current、old（以前のバージョンの形）、handWritten、other。
	definition string
}

func observe(t *testing.T, m machine) observation {
	t.Helper()
	return observeService(t, m, managedExecutable)
}

// observeService は、executable を登録したサービスについて、マシンの状態を読む。
func observeService(t *testing.T, m machine, executable string) observation {
	t.Helper()
	fields := strings.Fields(m.must(t, `
engine=$(pgrep -u tester -x sshc | head -1)
main=$(systemctl --user show sshc -p MainPID --value)
if [ -z "$engine" ]; then owner=none; elif [ "$engine" = "$main" ]; then owner=service; else owner=outside; fi
unit=$(systemctl --user show sshc -p ActiveState --value)
file=`+unitPath+`
if [ ! -e "$file" ]; then definition=none
elif ! head -1 "$file" | grep -q '^# Managed by sshc service install'; then definition=handWritten
elif ! grep -q 'ExecStart="`+executable+`" engine' "$file"; then definition=other
elif grep -q '^Environment=SSHC_KEEP_SHELLS=1' "$file"; then definition=current
else definition=old; fi
echo "$owner $unit $definition"`))
	if len(fields) != 3 {
		t.Fatalf("observation = %q", fields)
	}
	return observation{owner: fields[0], unit: fields[1], definition: fields[2]}
}
