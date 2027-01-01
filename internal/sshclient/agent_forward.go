package sshclient

import (
	"context"
	"io"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"
)

// agentChannelType は、接続先が agent を使うときに開くチャンネルの種類である。
const agentChannelType = "auth-agent@openssh.com"

// agentForward は、接続先が開く agent のチャンネルを、クライアントの ssh-agent へつなぐ。
//
// agent への接続は、OpenSSH の ssh と同じくチャンネルごとに開く。1本を使い回すと、agent が終わったときに切れ、agent が
// 同じ宛先で動き直しても、セッションを接続し直すまで使えない。x/crypto/ssh の ForwardToAgent は、1本を使い回す。
type agentForward struct {
	connector AgentConnector
	// context は、Close で取り消す。つないでいる agent への接続は、取り消されると閉じる。
	context context.Context
	cancel  context.CancelFunc
	// active は、つないでいるチャンネルの分だけ埋まる。
	active chan struct{}
}

func newAgentForward(ctx context.Context, connector AgentConnector) *agentForward {
	ctx, cancel := context.WithCancel(ctx)
	return &agentForward{
		connector: connector, context: ctx, cancel: cancel,
		active: make(chan struct{}, maxConcurrentForwardConnections),
	}
}

// Close は、つないでいる agent への接続をすべて閉じ、次のチャンネルを断る。
func (forward *agentForward) Close() error {
	forward.cancel()
	return nil
}

// serve は、接続先が開くチャンネルを、SSH の接続が終わるまで受ける。
func (forward *agentForward) serve(channels <-chan ssh.NewChannel) {
	for requested := range channels {
		select {
		case forward.active <- struct{}{}:
			go func() {
				defer func() { <-forward.active }()
				forward.lend(requested)
			}()
		default:
			_ = requested.Reject(ssh.ResourceShortage, "too many connections to the ssh-agent")
		}
	}
}

// lend は、チャンネル1本の要求を、そのために開いた agent への接続へ渡す。agent を開けなければ、チャンネルを断る。
func (forward *agentForward) lend(requested ssh.NewChannel) {
	conn, err := forward.connector.Connect(forward.context)
	if err != nil {
		_ = requested.Reject(ssh.ConnectionFailed, "the ssh-agent is not reachable")
		return
	}
	defer func() { _ = conn.Close() }()
	// 署名の返事はユーザーの操作を待つことがあり、期限を付けない。セッションが終わったら、接続を閉じて待つのをやめる。
	stopClosing := context.AfterFunc(forward.context, func() { _ = conn.Close() })
	defer stopClosing()

	channel, requests, err := requested.Accept()
	if err != nil {
		return
	}
	defer func() { _ = channel.Close() }()
	go ssh.DiscardRequests(requests)
	go func() { _, _ = io.Copy(io.Discard, channel.Stderr()) }()
	_ = agent.ServeAgent(agent.NewClient(conn), channel)
}
