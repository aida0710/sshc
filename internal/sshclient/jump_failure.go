package sshclient

import (
	"context"
	"errors"
	"fmt"
	"net"

	"golang.org/x/crypto/ssh"
)

// JumpHostError は、ProxyJump のルートの途中のホップ（踏み台）で接続が失敗したことを表す。
// 失敗の理由だけを出すと、ユーザーは最後の接続先の問題だと読み、そこを確かめに行く。どの踏み台の
// 何段目で止まったかを、理由の前に添えるために包む。理由の種類（ClassifyConnectFailure、errors.Is）は
// Unwrap で元の失敗のまま読める。
type JumpHostError struct {
	// Name は踏み台の接続名で、接続名の無い踏み台（user@host の形）は宛先である。
	Name string
	// Hop はルートの中で何番目か（1 始まり）、Hops は最後の接続先を含めたルートのホップ数である。
	Hop, Hops int
	Err       error
}

func (failure *JumpHostError) Error() string {
	return fmt.Sprintf("jump host %s (%d/%d): %v", failure.Name, failure.Hop, failure.Hops, failure.Err)
}

func (failure *JumpHostError) Unwrap() error { return failure.Err }

// sentence は、踏み台の名前と段を、元の失敗の文の前に添える。
func (failure *JumpHostError) sentence() string {
	return fmt.Sprintf("踏み台の%s（%d/%d）に接続できませんでした。", failure.Name, failure.Hop, failure.Hops) + FailureSentence(failure.Err)
}

// jumpHost は、次のホップへの TCP を載せる、接続済みの踏み台である。
type jumpHost struct {
	client *ssh.Client
	// name は、失敗の文で踏み台を名指す名前（connectionTarget）である。
	name string
}

// dial は、踏み台から target へ TCP で接続する。
func (host *jumpHost) dial(ctx context.Context, target Target) (net.Conn, error) {
	conn, err := host.client.DialContext(ctx, "tcp", target.Address())
	if err == nil {
		return conn, nil
	}
	if errors.Is(err, context.Canceled) {
		return nil, err
	}
	return nil, &BeyondJumpHostError{JumpHost: host.name, HostName: target.HostName, Address: target.Address(), Err: err}
}

// BeyondJumpHostError は、踏み台には接続できたが、踏み台から次のホップへ接続できなかったことを表す。名前を解決するのも
// TCP で接続するのも踏み台なので、踏み台の名前を添えないと、このマシンから接続先への問題だと読む。
type BeyondJumpHostError struct {
	// JumpHost は踏み台の名前（JumpHostError の Name と同じ）である。
	JumpHost string
	// HostName と Address は、踏み台が接続しようとした次のホップの HostName と、ポートを付けた宛先である。
	HostName, Address string
	Err               error
}

func (failure *BeyondJumpHostError) Error() string {
	return fmt.Sprintf("jump host %s could not connect to %s: %v", failure.JumpHost, failure.Address, failure.Err)
}

func (failure *BeyondJumpHostError) Unwrap() error { return failure.Err }

func (failure *BeyondJumpHostError) sentence() string {
	from := "踏み台の" + failure.JumpHost
	switch ClassifyConnectFailure(failure) {
	case ConnectFailureForwardingProhibited:
		return from + "がTCP転送を許可していません。AllowTcpForwardingとPermitOpenを確認してください。"
	case ConnectFailureHostNotFound:
		return from + "から" + failure.HostName + "の名前を解決できません。HostNameを確認してください。"
	case ConnectFailureRefused:
		return from + "から" + failure.Address + "への接続を拒否されました。SSHサーバーの稼働状況とポート番号を確認してください。"
	case ConnectFailureTimedOut:
		return from + "から" + failure.Address + "への接続に応答がありません。接続先の電源とネットワーク、ファイアウォールを確認してください。"
	case ConnectFailureHostUnreachable:
		return from + "から" + failure.Address + "に到達できません。ネットワークと接続先の電源を確認してください。"
	case ConnectFailureClosed:
		return from + "が接続を切断しました。踏み台のSSHサーバーの状態を確認してください。"
	}
	reason := failure.Err.Error()
	var refused *ssh.OpenChannelError
	if errors.As(failure.Err, &refused) {
		reason = refused.Message
	}
	return from + "から" + failure.Address + "に接続できませんでした：" + reason
}
