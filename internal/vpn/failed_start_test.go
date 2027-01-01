package vpn

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// 起動が失敗したときに、同じプロファイルの起動を待っていた接続がどう終わるかを確かめる。

// refusedRoute は、設定を渡したところで allowReply を呼ぶまで止まり、そのあとハンドシェイクの
// 失敗で終わるルートである。
type refusedRoute struct {
	manager *Manager
	calls   string
	// sending は、起動が設定を渡すところまで進むとできるファイルである。
	sending string
	// reply は、できると起動が失敗へ進むファイルである。
	reply string
}

func newRefusedRoute(t *testing.T) refusedRoute {
	t.Helper()
	markers := t.TempDir()
	route := refusedRoute{
		manager: managerWithDocker(t, ""), calls: dockerCallsFile(t),
		sending: filepath.Join(markers, "sending"), reply: filepath.Join(markers, "reply"),
	}
	failure := filepath.Join(route.manager.routeDirectory(validProfile().Name), failureFileName)
	route.manager.docker = fakeDocker(t, routeScript{
		calls: route.calls,
		exec: "cat > /dev/null; touch '" + route.sending + "'; " +
			"while [ ! -e '" + route.reply + "' ]; do sleep 0.05; done; " +
			`echo '{"reason":"` + string(FailureHandshakeTimeout) + `"}' > '` + failure + "'",
	}.String())
	return route
}

// start は、シークレット secrets での起動を始め、その結果を受け取るチャネルを返す。
func (route refusedRoute) start(ctx context.Context, secrets Secrets) <-chan error {
	started := make(chan error, 1)
	go func() {
		started <- route.manager.Start(ctx, validProfile().Name, fixedRoute(validProfile(), secrets))
	}()
	return started
}

// waitUntilWaiting は、waiting 本の起動が鍵を待つまで待つ。
func (route refusedRoute) waitUntilWaiting(t *testing.T, waiting int32) {
	t.Helper()
	transition := &route.manager.state(validProfile().Name).transition
	waitFor(t, "あとの起動が鍵を待ち始める", func() bool { return transition.waiting.Load() == waiting })
}

// allowReply は、止まっている起動を、VPNサーバーとのハンドシェイクの失敗へ進める。
func (route refusedRoute) allowReply(t *testing.T) {
	t.Helper()
	if err := os.WriteFile(route.reply, nil, 0o600); err != nil {
		t.Fatal(err)
	}
}

// requireRefused は、起動がハンドシェイクの失敗で終わったことを確かめる。
func requireRefused(t *testing.T, started <-chan error) {
	t.Helper()
	err := receiveWithin(t, started, "Start")
	var failure *RouteFailure
	if !errors.As(err, &failure) || failure.Reason != FailureHandshakeTimeout {
		t.Fatalf("Start = %v, want %s", err, FailureHandshakeTimeout)
	}
}

// requireContainerRuns は、コンテナを起動した回数を確かめる。起動のたびに、VPNサーバーへの
// 認証を最初から行う。
func (route refusedRoute) requireContainerRuns(t *testing.T, want int) {
	t.Helper()
	calls, runs := dockerCalls(t, route.calls), 0
	for _, call := range calls {
		if strings.HasPrefix(call, "run ") {
			runs++
		}
	}
	if runs != want {
		t.Fatalf("コンテナを %d 回起動した, want %d: %q", runs, want, calls)
	}
}

// 同じ起動を待っていた接続は、その起動が失敗すると、認証をやり直さずに同じ理由で終わる。
// 順にやり直すと、誤ったパスワードでの認証やスマートフォンへの通知が、接続の数だけ続く。
func TestStartsWaitingForAStartThatFailsEndWithItsReason(t *testing.T) {
	route := newRefusedRoute(t)
	first := route.start(context.Background(), validSecrets())
	waitFor(t, "1本目が設定を渡すところまで進む", fileExists(route.sending))
	second := route.start(context.Background(), validSecrets())
	third := route.start(context.Background(), validSecrets())
	route.waitUntilWaiting(t, 2)

	route.allowReply(t)

	for _, started := range []<-chan error{first, second, third} {
		requireRefused(t, started)
	}
	route.requireContainerRuns(t, 1)
}

// 失敗が終わったあとで頼まれた起動は、前の失敗を返さずに起動する。
func TestAStartAskedForAfterAFailureStartsTheRouteAgain(t *testing.T) {
	route := newRefusedRoute(t)
	route.allowReply(t)
	requireRefused(t, route.start(context.Background(), validSecrets()))

	requireRefused(t, route.start(context.Background(), validSecrets()))

	route.requireContainerRuns(t, 2)
}

// 待っているあいだにシークレットが直されていれば、前の失敗を返さずに、直した内容で起動する。
func TestAWaitingStartWhoseSecretsWereCorrectedStartsTheRoute(t *testing.T) {
	corrected := Secrets{WireGuard: &WireGuardSecrets{
		Config: strings.Replace(validSecrets().WireGuard.Config, "AllowedIPs = 0.0.0.0/0", "AllowedIPs = 10.9.0.0/16", 1),
	}}
	route := newRefusedRoute(t)
	first := route.start(context.Background(), validSecrets())
	waitFor(t, "1本目が設定を渡すところまで進む", fileExists(route.sending))
	second := route.start(context.Background(), corrected)
	route.waitUntilWaiting(t, 1)

	route.allowReply(t)

	requireRefused(t, first)
	requireRefused(t, second)
	route.requireContainerRuns(t, 2)
}

// 先の起動を呼び出し側が取り消したとき（1枚目のタブを閉じたなど）は、待っていた接続が
// 代わりに起動する。
func TestAWaitingStartTakesOverWhenTheOneInProgressIsCancelled(t *testing.T) {
	route := newRefusedRoute(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	first := route.start(ctx, validSecrets())
	waitFor(t, "1本目が設定を渡すところまで進む", fileExists(route.sending))
	second := route.start(context.Background(), validSecrets())
	route.waitUntilWaiting(t, 1)

	cancel()

	if err := receiveWithin(t, first, "Start"); !errors.Is(err, context.Canceled) {
		t.Fatalf("1本目の Start = %v, want context.Canceled", err)
	}
	route.allowReply(t)
	requireRefused(t, second)
	route.requireContainerRuns(t, 2)
}
