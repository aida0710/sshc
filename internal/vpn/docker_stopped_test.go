package vpn

import (
	"context"
	"errors"
	"path/filepath"
	"testing"
)

// docker を一度見つけたあとで Docker が止まったときに、ルートの起動と停止が返す理由を確かめる。
// docker の文はバージョンで変わるので、どの検査も、docker info に答えるかだけで見分ける。

// unreachableDaemon は、Docker に接続できない docker の答え方（sh の文）である。
const unreachableDaemon = "echo 'failed to connect to the docker API at unix:///fixture/docker.sock' >&2; exit 1"

// Docker を見つけたあとで終了すると、起動も切断も、Docker が起動していないことを理由に
// 終わる。docker の生の文だけを返すと、Terminal は直らない失敗で再接続を繰り返す。
func TestStoppingDockerAfterItWasFoundIsReportedAsDockerNotRunning(t *testing.T) {
	profile := validProfile()
	for _, test := range []struct {
		name string
		call func(*Manager) error
	}{
		{"起動", func(manager *Manager) error {
			return manager.Start(context.Background(), profile.Name, fixedRoute(profile, validSecrets()))
		}},
		{"停止", func(manager *Manager) error { return manager.Stop(context.Background(), profile.Name) }},
		{"切断", func(manager *Manager) error { return manager.Disconnect(context.Background(), profile.Name) }},
		{"プロファイルの削除", func(manager *Manager) error { return manager.Forget(context.Background(), profile.Name) }},
	} {
		t.Run(test.name, func(t *testing.T) {
			manager := managerWithDocker(t, unreachableDaemon+"\n")

			if err := test.call(manager); !errors.Is(err, ErrDockerNotRunning) {
				t.Fatalf("err = %v, want ErrDockerNotRunning", err)
			}
		})
	}
}

// トンネルを待っているあいだに Docker を終了したときも、同じ理由で終わる。
func TestStoppingDockerWhileWaitingForTheTunnelIsReportedAsDockerNotRunning(t *testing.T) {
	stopped := filepath.Join(t.TempDir(), "stopped")
	manager := managerWithDocker(t, `if [ -e '`+stopped+`' ]; then `+unreachableDaemon+`; fi
case "$1" in
container) echo 'Error response from daemon: No such container: x' >&2; exit 1 ;;
exec) cat > /dev/null; touch '`+stopped+`' ;;
esac
exit 0
`)
	profile := validProfile()

	err := manager.Start(context.Background(), profile.Name, fixedRoute(profile, validSecrets()))

	if !errors.Is(err, ErrDockerNotRunning) {
		t.Fatalf("Start = %v, want ErrDockerNotRunning", err)
	}
}

// Docker が動いていれば、コンテナの問い合わせの失敗を Docker の停止とは言わない。
func TestAFailedInspectionIsNotReportedAsDockerNotRunningWhileDockerAnswers(t *testing.T) {
	manager := managerWithDocker(t, `case "$1" in
container) echo 'Error response from daemon: fixture failure' >&2; exit 1 ;;
esac
exit 0
`)
	profile := validProfile()

	err := manager.Start(context.Background(), profile.Name, fixedRoute(profile, validSecrets()))

	if err == nil || errors.Is(err, ErrDockerNotRunning) {
		t.Fatalf("Start = %v, want a failure that is not ErrDockerNotRunning", err)
	}
}

// 問い合わせの途中で呼び出し側が取り消した起動は、Docker の停止ではなく取り消しで終わる。
func TestACancelledInspectionIsNotReportedAsDockerNotRunning(t *testing.T) {
	inspecting := filepath.Join(t.TempDir(), "inspecting")
	manager := managerWithDocker(t, `case "$1" in
container) touch '`+inspecting+`'; exec sleep 30 ;;
esac
`+unreachableDaemon+"\n")
	profile := validProfile()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := make(chan error, 1)
	go func() { started <- manager.Start(ctx, profile.Name, fixedRoute(profile, validSecrets())) }()
	waitFor(t, "起動がコンテナの問い合わせまで進む", fileExists(inspecting))

	cancel()

	err := receiveWithin(t, started, "Start")
	if !errors.Is(err, context.Canceled) || errors.Is(err, ErrDockerNotRunning) {
		t.Fatalf("Start = %v, want only context.Canceled", err)
	}
}
