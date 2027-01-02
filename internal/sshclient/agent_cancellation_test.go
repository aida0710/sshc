package sshclient_test

import (
	"context"
	"errors"
	"net"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/sshclient"
)

// silentAgent は、接続は受け付けるが、何も答えない agent である。
type silentAgent struct{ opened chan net.Conn }

func (silentAgent) Address() string { return windowsAgentPipe }

func (a silentAgent) Connect(context.Context) (net.Conn, error) {
	client, server := net.Pipe()
	go func() {
		// 要求は受け取る。返事だけが来ない。
		buffer := make([]byte, 256)
		for {
			if _, err := server.Read(buffer); err != nil {
				return
			}
		}
	}()
	a.opened <- client
	return client, nil
}

func TestAnAuthenticationTestEndsWhenTheAgentNeverAnswers(t *testing.T) {
	path, _ := writeKey(t, t.TempDir(), "id_ed25519", nil)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{newHostKey(t).PublicKey()}})
	target := targetWith(server, path)
	silent := silentAgent{opened: make(chan net.Conn, 1)}
	dialer := dialerFor(t, server, sshclient.Auth{Agent: silent})
	dialer.ProbeTimeout = silentProbeTimeout
	finished := make(chan error, 1)
	go func() {
		_, err := dialer.Probe(context.Background(), target)
		finished <- err
	}()
	agentConnection := <-silent.opened

	select {
	case err := <-finished:
		if !errors.Is(err, context.DeadlineExceeded) {
			t.Errorf("Probe = %v, want the timeout", err)
		}
	case <-time.After(10 * time.Second):
		// 検査を終わらせるために、agent の側から閉じる。
		_ = agentConnection.Close()
		<-finished
		t.Fatal("the authentication test was still waiting for the agent long after its timeout")
	}
}

func TestCancellingAConnectionEndsTheWaitForAnAgentThatNeverAnswers(t *testing.T) {
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{newHostKey(t).PublicKey()}})
	silent := silentAgent{opened: make(chan net.Conn, 1)}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan error, 1)
	go func() {
		_, err := dialerFor(t, server, sshclient.Auth{Agent: silent}).Run(ctx, targetWith(server), sshclient.Command{Line: "true"})
		finished <- err
	}()
	agentConnection := <-silent.opened
	cancel()

	select {
	case err := <-finished:
		if !errors.Is(err, context.Canceled) {
			t.Errorf("Run = %v, want the cancellation", err)
		}
	case <-time.After(10 * time.Second):
		_ = agentConnection.Close()
		<-finished
		t.Fatal("the cancelled connection was still waiting for the agent")
	}
}
