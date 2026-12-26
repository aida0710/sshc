//go:build lifecycle_qa

package lifecycle

import (
	"strings"
	"testing"
)

// limitServiceMemory は、サービスのメモリの上限を、この起動のあいだだけ下げる。上限の無いマシンでは、メモリ不足を
// 起こすとマシン全体を巻き込む。engine は 100MB も使わないので、止められるのは、上限まで使うプログラムになる。
const limitServiceMemory = `systemctl --user set-property --runtime sshc.service MemoryMax=400M MemorySwapMax=0`

// exhaustMemoryInService は、メモリを使い切るプログラムを unit の cgroup で走らせ、カーネルに止められるまで待つ。
// ターミナルで動かしたプログラムの代わりである。cgroup に入れてからメモリを使わせるため、いったん自分を止めて待つ。
func exhaustMemoryInService(t *testing.T, m machine) {
	t.Helper()
	done := m.root(t, `
group=/sys/fs/cgroup$(runuser -u tester -- env XDG_RUNTIME_DIR=/run/user/1001 systemctl --user show sshc -p ControlGroup --value)
# 上限が効いていないまま走らせると、試験を動かしているマシンのメモリを使い切る。
grep -qs '^[0-9]' "$group/memory.max" || { echo "the service has no memory limit"; exit 1; }
rm -f /tmp/hungry.pid
runuser -u tester -- setsid bash -c 'echo $$ > /tmp/hungry.pid; kill -STOP $$; exec tail /dev/zero' >/dev/null 2>&1 &
until [ -s /tmp/hungry.pid ] && grep -q '^State:.T' "/proc/$(cat /tmp/hungry.pid)/status"; do sleep 0.1; done
hungry=$(cat /tmp/hungry.pid)
echo "$hungry" > "$group/cgroup.procs"
kill -CONT "$hungry"
# systemd が unit を止めると、cgroup ごと無くなる。
for attempt in $(seq 1 300); do
  grep -qs '^oom_kill [1-9]' "$group/memory.events" && exit 0
  [ -d "$group" ] || exit 0
  sleep 0.1
done
exit 1`)
	if done.code != 0 {
		t.Fatalf("no program ran out of memory in the service: %s", done.output)
	}
}

func TestAProgramThatRunsOutOfMemoryLeavesTheEngineAndTheOtherSessionsRunning(t *testing.T) {
	m := qaMachine(t)
	installSSHC(t, m)
	resetMachine(t, m)
	t.Cleanup(func() { resetMachine(t, m) })
	m.must(t, installService+"; "+limitServiceMemory)
	keepUnstoppableChildInService(t, m)
	const running = `echo "$(systemctl --user show sshc -p ActiveState -p MainPID --value | tr '\n' ' ') $(pgrep -u tester -x sleep)"`
	before := strings.TrimSpace(m.must(t, running))

	exhaustMemoryInService(t, m)

	// systemd は、cgroup のメモリ不足の知らせを受けてから unit を止め始める。止めるなら、この間に始まる。
	m.must(t, `sleep 2`)
	if after := strings.TrimSpace(m.must(t, running)); after != before {
		t.Fatalf("the engine and the other session were %q before a program ran out of memory, %q after", before, after)
	}
}
