//go:build lifecycle_qa

package lifecycle

import (
	"os"
	"strings"
	"testing"
)

// Homebrew が入れたのと同じ配置である。sshc は、実行ファイルが Cellar の中にあり、同じ prefix に brew が
// あると、Homebrew の導入として扱う。サービスには、更新しても変わらない opt のパスを登録する。
const (
	brewPrefix     = "/home/tester/homebrew"
	brewExecutable = brewPrefix + "/opt/sshc/bin/sshc"
	// oldVersion は、更新する前のバージョンである。make qa-lifecycle が、この名前を付けてビルドする。
	oldVersion = "v0.0.1"
)

// installWithHomebrew は、oldVersion の sshc を Homebrew の配置で置く。brew は、upgrade で
// 新しいバージョンの keg を作り、opt の向き先を替え、古い keg を消す代わりのスクリプトである。
// 新しいバージョンの中身は今のソースで、最新のリリースと同じ番号を名乗る。sshc update は、
// GitHub に最新のリリースを尋ね、入れた実行ファイルがその番号を名乗ることを確かめるためである。
func installWithHomebrew(t *testing.T, m machine, newVersion string) {
	t.Helper()
	m.must(t, `
rm -rf `+brewPrefix+` && mkdir -p `+brewPrefix+`/bin `+brewPrefix+`/opt `+brewPrefix+`/Cellar/sshc/`+strings.TrimPrefix(oldVersion, "v")+`/bin
cp /qa-sshc-old `+brewPrefix+`/Cellar/sshc/`+strings.TrimPrefix(oldVersion, "v")+`/bin/sshc
ln -sfn ../Cellar/sshc/`+strings.TrimPrefix(oldVersion, "v")+` `+brewPrefix+`/opt/sshc
cat > `+brewPrefix+`/bin/brew <<'BREW'
#!/bin/sh
prefix=`+brewPrefix+`
new=`+strings.TrimPrefix(newVersion, "v")+`
case "$1" in
--prefix) echo "$prefix/opt/sshc" ;;
upgrade)
  mkdir -p "$prefix/Cellar/sshc/$new/bin"
  cp /qa-sshc-new "$prefix/Cellar/sshc/$new/bin/sshc"
  ln -sfn "../Cellar/sshc/$new" "$prefix/opt/sshc"
  find "$prefix/Cellar/sshc" -mindepth 1 -maxdepth 1 ! -name "$new" -exec rm -rf {} +
  echo "==> Upgrading aida0710/tap/sshc to $new"
  ;;
*) echo "the stand-in brew does not know: $*" >&2; exit 1 ;;
esac
BREW
chmod 755 `+brewPrefix+`/bin/brew`)
}

// updateScenario は、sshc update を実行する前のマシンの状態と、更新のあとに期待する結果である。
type updateScenario struct {
	name        string
	description string
	// prepare は、S に入った更新前の sshc のパスで、状態を作る。
	prepare string
	code    int
	// engineVersion は、更新のあとで動いている engine のバージョンである。動いていなければ空。
	// new は新しいバージョン、old は更新前のバージョンを表す。
	engineVersion string
	owner         string
	unit          string
	definition    string
	says          string
}

// brewUnitWrittenByV085 は、v0.85.0 までの形の unit を、Homebrew の opt のパスで書いたものである。
var brewUnitWrittenByV085 = strings.ReplaceAll(unitWrittenByV085, managedExecutable, brewExecutable)

var updateScenarios = []updateScenario{
	{
		name: "service", description: "サービスで稼働",
		prepare: `$S service install --yes >/dev/null`,
		code:    ok, engineVersion: "new", owner: "service", unit: "active", definition: "current", says: "managed service restarted",
	},
	{
		name: "oldUnitRunning", description: "v0.85.0 の形の定義、サービスで稼働",
		prepare: "mkdir -p ~/.config/systemd/user && cat > " + unitPath + " <<'UNIT'\n" + brewUnitWrittenByV085 + "UNIT\n" +
			`systemctl --user daemon-reload; systemctl --user enable sshc >/dev/null 2>&1; systemctl --user start sshc
for attempt in $(seq 1 100); do $S status >/dev/null 2>&1 && break; sleep 0.2; done`,
		code: ok, engineVersion: "new", owner: "service", unit: "active", definition: "current", says: "managed service restarted",
	},
	{
		name: "serviceStopped", description: "サービス登録済み、sshc stop で停止",
		prepare: `$S service install --yes >/dev/null; $S stop >/dev/null 2>&1; ` + waitForUnitInactive,
		code:    ok, engineVersion: "", owner: "none", unit: "inactive", definition: "current", says: "updated to",
	},
	{
		name: "serviceFailed", description: "サービス登録済み、起動の失敗で停止（failed）、エンジンなし",
		prepare: `$S service install --yes >/dev/null; $S stop >/dev/null 2>&1; ` + waitForUnitInactive + `
(flock ~/.ssh/sshc/engine.lock sleep 30 >/dev/null 2>&1 &)
sleep 0.5
systemctl --user start sshc >/dev/null 2>&1
` + waitForUnitFailed + ` || exit 1
pkill -9 -u tester -x flock; pkill -9 -u tester -x sleep; true`,
		code: ok, engineVersion: "new", owner: "service", unit: "active", definition: "current", says: "managed service restarted",
	},
	{
		name: "outside", description: "サービス登録済み、エンジンはサービスの外で稼働（unit は failed）",
		prepare: `$S service install --yes >/dev/null; $S stop >/dev/null 2>&1; ` + waitForUnitInactive + `
setsid $S engine --background </dev/null >/dev/null 2>&1 &
for attempt in $(seq 1 100); do $S status >/dev/null 2>&1 && break; sleep 0.2; done
systemctl --user start sshc >/dev/null 2>&1
` + waitForUnitFailed,
		// sshc update は、サービスの外の engine を入れ替えない。起動し直す方法を案内する。
		code: ok, engineVersion: "old", owner: "outside", unit: "failed", definition: "current", says: "sshc restart",
	},
	{
		name: "background", description: "サービス未登録、バックグラウンドで稼働",
		prepare: `$S open --no-browser >/dev/null`,
		code:    ok, engineVersion: "old", owner: "outside", unit: "inactive", definition: "none", says: "sshc restart",
	},
}

// TestUpdateReplacesTheEngineThatTheServiceRuns は、古いバージョンの sshc update を最後まで実行する。
// 更新するのは古いバイナリで、サービスの再起動は、入れた新しいバイナリが行う。
func TestUpdateReplacesTheEngineThatTheServiceRuns(t *testing.T) {
	m := qaMachine(t)
	newVersion := os.Getenv("SSHC_QA_LATEST_RELEASE")
	if newVersion == "" {
		t.Skip("the latest release could not be read from GitHub, so sshc update has nothing to install")
	}
	t.Cleanup(func() { resetMachine(t, m) })
	for _, scenario := range updateScenarios {
		t.Run(scenario.name, func(t *testing.T) {
			resetMachine(t, m)
			installWithHomebrew(t, m, newVersion)
			m.must(t, "S="+brewPrefix+"/opt/sshc/bin/sshc\n"+scenario.prepare)
			done := m.tester(t, brewExecutable+" update --yes")
			after := observeService(t, m, brewExecutable)
			running := strings.TrimSpace(m.tester(t, brewExecutable+` status 2>/dev/null | sed -n 's/^version *//p'`).output)
			wantRunning := map[string]string{"new": newVersion, "old": oldVersion, "": ""}[scenario.engineVersion]

			problems := outcome{
				want: expectation{code: scenario.code, owner: scenario.owner, unit: scenario.unit, definition: scenario.definition, says: scenario.says},
				code: done.code, after: after, output: done.output,
			}.differences()
			if running != wantRunning {
				problems = append(problems, "engine version = "+running+", want "+wantRunning)
			}
			if installed := strings.TrimSpace(m.must(t, brewExecutable+" version | cut -d' ' -f2")); installed != newVersion {
				problems = append(problems, "installed version = "+installed+", want "+newVersion)
			}
			for _, problem := range problems {
				t.Error(problem)
			}
			if len(problems) > 0 {
				t.Logf("output:\n%s", done.output)
			}
		})
	}
}
