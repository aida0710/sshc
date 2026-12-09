package sshclient

import (
	"context"
	"errors"
	"fmt"

	"golang.org/x/crypto/ssh"

	"sshc/internal/terminal"
)

// 確かめて開く転送（terminal.ForwardRequest.CheckDestination）。ローカル転送は、待ち受けを開いただけでは、接続先が
// 転送先へつなぐかが分からない。接続先が転送を許可していなくても（sshd の AllowTcpForwarding no）、転送先を誰も
// 待ち受けていなくても、待ち受けは開け、届いた接続が1本ずつ断られるだけである。localhost のリンクを転送して開く
// ときは、開いたページがリセットされるだけで何が起きたか分からないので、開く前に1度つないでみる。

// checkDestination は、開いた一時転送 forward の転送先へ、接続先から direct-tcpip のチャンネルを1度開いてみて、
// すぐ閉じる。断られたら転送を閉じ、理由の語を Problem に入れて terminal.ErrForwardUnreachable で返す。ctx が
// 終わったときも転送を閉じる。
func (f *forwards) checkDestination(ctx context.Context, client *ssh.Client, forward terminal.Forward) (terminal.Forward, error) {
	connection, err := client.DialContext(ctx, "tcp", forward.To)
	if err == nil {
		_ = connection.Close()
		return forward, nil
	}
	_ = f.stop(forward.ID)
	if ctx.Err() != nil {
		return terminal.Forward{}, ctx.Err()
	}
	refused := terminal.Forward{Kind: forward.Kind, To: forward.To, Temporary: true, Problem: ForwardDialProblem(err)}
	return refused, fmt.Errorf("%w: %w", terminal.ErrForwardUnreachable, err)
}

// ForwardDialProblem は、接続先が転送先へのチャンネルを開かなかった理由を、terminal.ForwardProblem* の語にする。
// OpenSSH は、転送を許可していないときと PermitOpen で断るときは administratively prohibited を、転送先へ
// つなげなかったとき（connection refused など）は connect failed を返す。
func ForwardDialProblem(err error) string {
	var refused *ssh.OpenChannelError
	if !errors.As(err, &refused) {
		return terminal.ForwardProblemFailed
	}
	switch refused.Reason {
	case ssh.Prohibited:
		return terminal.ForwardProblemRemoteProhibited
	case ssh.ConnectionFailed:
		return terminal.ForwardProblemDestinationRefused
	}
	return terminal.ForwardProblemFailed
}
