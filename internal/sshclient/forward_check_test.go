package sshclient_test

import (
	"context"
	"errors"
	"net"
	"testing"

	"sshc/internal/terminal"
)

// checkedLocalForward は、転送先へつなげるかを確かめてから開く、localhost のリンクのための転送の求めである。
func checkedLocalForward(destination string) terminal.ForwardRequest {
	return terminal.ForwardRequest{Kind: terminal.ForwardLocal, ListenPort: "0", Destination: destination, CheckDestination: true}
}

// 接続先が転送を許可していない（sshd の AllowTcpForwarding no）と、待ち受けは開けても、届いた接続はどれも断られる。
// 確かめて開く転送は、開かずに理由を返し、一覧にも残さない。
func TestACheckedForwardIsNotOpenedWhenTheServerDoesNotAllowForwarding(t *testing.T) {
	process, _, _ := openForwardingSession(t, serverOptions{ProhibitDirectTCPIP: true}, nil)
	controller := process.(terminal.ForwardController)

	forward, err := controller.StartForward(context.Background(), checkedLocalForward("localhost:5173"))
	if !errors.Is(err, terminal.ErrForwardUnreachable) || forward.Problem != terminal.ForwardProblemRemoteProhibited {
		t.Fatalf("forward = %#v, err = %v; want it refused because forwarding is not allowed", forward, err)
	}
	if got := process.(terminal.Forwarder).Forwards(); len(got) != 0 {
		t.Fatalf("forwards after the refusal = %#v", got)
	}
}

// 接続先でそのポートを誰も待ち受けていないと、接続先の sshd は転送先へつなげず、チャンネルを断る。
func TestACheckedForwardIsNotOpenedWhenNothingListensOnTheDestination(t *testing.T) {
	process, _ := forwardingSession(t, nil)
	controller := process.(terminal.ForwardController)

	forward, err := controller.StartForward(context.Background(), checkedLocalForward("localhost:5173"))
	if !errors.Is(err, terminal.ErrForwardUnreachable) || forward.Problem != terminal.ForwardProblemDestinationRefused {
		t.Fatalf("forward = %#v, err = %v; want it refused because nothing listens", forward, err)
	}
	if got := process.(terminal.Forwarder).Forwards(); len(got) != 0 {
		t.Fatalf("forwards after the refusal = %#v", got)
	}
}

func TestACheckedForwardThatReachesItsDestinationStaysOpen(t *testing.T) {
	destination := echoServer(t)
	process, server := forwardingSession(t, nil)
	server.allow(destination)
	controller := process.(terminal.ForwardController)

	forward, err := controller.StartForward(context.Background(), checkedLocalForward(destination))
	if err != nil {
		t.Fatal(err)
	}
	if got := process.(terminal.Forwarder).Forwards(); len(got) != 1 || got[0].ID != forward.ID {
		t.Fatalf("forwards = %#v, want the checked forward", got)
	}
	connection, err := net.Dial("tcp", forward.Listen)
	if err != nil {
		t.Fatalf("the checked forward is not listening: %v", err)
	}
	_ = connection.Close()
}

// ユーザーがポート転送の画面で足す転送は、OpenSSH の -L と同じく、転送先がまだ待ち受けていなくても開く。転送を
// 先に用意してから、サーバーを起動することがあるためである。
func TestAForwardWithoutTheCheckOpensBeforeItsDestinationListens(t *testing.T) {
	process, _ := forwardingSession(t, nil)
	controller := process.(terminal.ForwardController)

	request := checkedLocalForward("localhost:5173")
	request.CheckDestination = false
	if _, err := controller.StartForward(context.Background(), request); err != nil {
		t.Fatalf("an unchecked forward to a port nobody listens on was refused: %v", err)
	}
}

// 確かめられるのは、このマシンで待ち受けて接続先へつなぐ転送だけである。
func TestOnlyALocalForwardCanBeChecked(t *testing.T) {
	process, _ := forwardingSession(t, nil)
	controller := process.(terminal.ForwardController)

	request := checkedLocalForward("")
	request.Kind = terminal.ForwardDynamic
	if _, err := controller.StartForward(context.Background(), request); !errors.Is(err, terminal.ErrInvalidForward) {
		t.Fatalf("err for a checked dynamic forward = %v, want ErrInvalidForward", err)
	}
}
