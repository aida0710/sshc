package sshclient

import (
	"context"
	"io"
	"net"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"sshc/internal/connectionlog"
)

// AgentConnector は、ssh-agent の宛先と開き方である。
//
// 宛先の決め方は OS ごとに違う。Unix は SSH_AUTH_SOCK の unix socket、Windows は
// OpenSSH の固定の named pipe である。ここでは決めず、Keys 画面の agent と同じ
// keys.Agent を受け取る。接続の公開鍵認証、agent 転送、Keys 画面の登録が同じ
// agent を指すようにするためである。
type AgentConnector interface {
	// Address は接続ログに出す宛先である。空なら agent は設定されていない。
	Address() string
	// Connect は agent への接続を開く。署名の要求は認証や転送のあいだのいつ来るか
	// 分からないので、開いた後の読み書きに期限を付けない実装を渡す。
	Connect(ctx context.Context) (net.Conn, error)
}

// agentFor は、この接続の公開鍵認証と agent 転送に使う agent を返す。nil なら agent を使わない。
//
// 設定の IdentityAgent が名指した agent を、既定の agent より先に選ぶ。名指した agent を開けない
// ときに既定の agent へ替えることはしない。届くかどうかは開くまで分からず、開けなければ公開鍵認証の
// 失敗として扱って次の方式へ進む。
func (a Auth) agentFor(target Target) AgentConnector {
	identityAgent := target.IdentityAgent
	switch {
	case identityAgent.Disabled:
		return nil
	case identityAgent.Address != "" && a.AgentAt == nil:
		return nil
	case identityAgent.Address != "":
		return a.AgentAt(identityAgent.Address)
	case a.Agent == nil || a.Agent.Address() == "":
		return nil
	default:
		return a.Agent
	}
}

// agentSigners は、ssh-agent が持つ鍵を返す。
//
// 鍵は認証中に署名を求めるのにこの接続を使うので、開いた接続は register へ渡し、ハンドシェイクのあとに閉じる。
//
// 一覧と署名の返事は、ユーザーの操作（パスワードマネージャーのロック解除、Touch ID）を待つことがあるので、期限を
// 付けない。応答しない agent を待つのは ctx が取り消されるまでで、取り消されたら接続を閉じて待つのをやめる。
func (a Auth) agentSigners(ctx context.Context, connector AgentConnector, register func(io.Closer)) ([]ssh.Signer, error) {
	a.trace.say(connectionlog.Detailed, "ssh-agentの鍵を読み取ります（%s）。", connector.Address())
	conn, err := connector.Connect(ctx)
	if err != nil {
		return nil, err
	}
	register(conn)
	context.AfterFunc(ctx, func() { _ = conn.Close() })
	signers, err := agent.NewClient(conn).Signers()
	if err != nil {
		return nil, err
	}
	a.trace.say(connectionlog.Detailed, "ssh-agentの鍵：%d件（%s）", len(signers), connector.Address())
	for _, signer := range signers {
		a.trace.say(connectionlog.Full, "ssh-agentの鍵：%s", describeKey(signer.PublicKey()))
	}
	return signers, nil
}
