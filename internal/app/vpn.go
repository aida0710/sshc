package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"time"

	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/vpn"
	"sshc/internal/vpnprofile"
	"sshc/internal/vpnrefusal"
)

// vpnStateDirectory は、中継のソケットを置く engine 専用ディレクトリである。
// ワークスペースの中にあるが、同期からは外してある。socket は運べない。
const vpnStateDirectory = "sshc/vpn"

const (
	// vpnIdleTimeout は、接続が一本も通っていないルートを停止するまでの長さである。
	// 接続と接続のあいだに張り直させない程度には長く、忘れたコンテナが一日
	// 動き続けない程度には短くする。
	vpnIdleTimeout = 10 * time.Minute
	// vpnSweepInterval は、無操作のルートを探しに行く間隔である。
	vpnSweepInterval = time.Minute
	// vpnStopTimeout は、engine を終えるときにルートを停止するのを待つ上限である。
	// docker が応えないマシンで、終了そのものが止まらないようにする。
	vpnStopTimeout = 30 * time.Second
)

// superviseVPNRoutes は、engine が動いているあいだルートの寿命を見る。
//
// 起動したときに、前回の engine が残したコンテナを回収する。引き継がないのは、
// そのコンテナがどの設定でルートを確立したのかを確かめられないからである。その後は、
// 誰も通っていないルートを停止し続ける。
func superviseVPNRoutes(ctx context.Context, routes *vpn.Manager, logger *slog.Logger) {
	if err := routes.DiscardOrphans(ctx); logger != nil && orphanDiscardNeedsAttention(err) {
		logger.Warn("discard vpn routes left by a previous engine", "error", err)
	}
	ticker := time.NewTicker(vpnSweepInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			routes.StopIdle(ctx, vpnIdleTimeout)
		}
	}
}

// orphanDiscardNeedsAttention は、前回のルートを回収できなかったことをユーザーに知らせるかを返す。
//
// Docker が入っていない、または動いていないマシンでは、前回のコンテナも動いていないので
// 回収するものが無い。VPN を使わないユーザーに、起動のたびに警告を出さない。止まっている
// コンテナは、Docker が動いている状態で engine を次に起動したときに回収する。
func orphanDiscardNeedsAttention(err error) bool {
	return err != nil && !errors.Is(err, vpn.ErrDockerMissing) && !errors.Is(err, vpn.ErrDockerNotRunning)
}

// vpnRoute は、プロファイル名から設定とシークレットを集め、そのルートで接続先へ接続する。
//
// address は、プロファイルを付けた接続の HostName と Port である。断った理由は、
// Terminal の接続ログに日本語の文で出す。
func vpnRoute(
	profiles *vpnprofile.Service,
	routes *vpn.Manager,
) func(context.Context, string, string) (net.Conn, error) {
	return func(ctx context.Context, name, address string) (net.Conn, error) {
		if err := refuseRestartAfterDisconnect(ctx, name, routes.Disconnected(name)); err != nil {
			return nil, err
		}
		connection, err := routes.Dial(ctx, vpn.DialRequest{Profile: name, Source: profiles.RouteSource(name), Address: address})
		if err == nil {
			return connection, nil
		}
		// 起動の途中でユーザーが切断した。自動再接続を断るときと同じ文で知らせる。
		if errors.Is(err, vpn.ErrRouteDisconnected) {
			return nil, routeDisconnectedError(name)
		}
		refusal, known := vpnrefusal.Of(err)
		if !known {
			return nil, err
		}
		sentence := vpnrefusal.Sentence(refusal)
		if vpnrefusal.HasLogs(refusal.Code) {
			sentence += "詳しくはVPN画面の「ログ」、または " + vpnrefusal.ProfileCommand("logs", name) + " で確認してください。"
		}
		return nil, &sshclient.ExplainedError{Sentence: sentence, Err: err}
	}
}

// refuseRestartAfterDisconnect は、ユーザーが切断したルートを、自動再接続の試みでは
// 起動し直さない。
//
// VPN画面の「切断」や `sshc vpn down` でルートを止めると、それを通っていた接続も
// 切れる。その自動再接続がルートを起動し直すと、切断が数秒で取り消されてしまう。
// ［再接続］の操作や新しく開いた接続は、ユーザーがいま接続を求めているので、ルートを
// 起動する。
func refuseRestartAfterDisconnect(ctx context.Context, name string, disconnected bool) error {
	if !disconnected || !terminal.IsAutomaticReconnect(ctx) {
		return nil
	}
	return routeDisconnectedError(name)
}

// routeDisconnectedError は、ユーザーがルート name を切断したので接続しなかったことを、
// ［再接続］で接続し直せることと一緒に知らせる。
func routeDisconnectedError(name string) error {
	return &sshclient.ExplainedError{
		Sentence: fmt.Sprintf("VPNルート「%s」は切断されています。［再接続］を押すと、VPNルートを起動して接続し直します。", name),
		Err:      vpn.ErrRouteDisconnected,
	}
}
