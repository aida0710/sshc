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

const (
	// routeProbeTimeout は、ルートができたあとの接続と認証が、重いマシンでも収まる長さである。
	routeProbeTimeout = time.Second
	// routeStartTime は、スマートフォンでの承認のように、認証テストの上限より長くかかるルートの起動である。
	routeStartTime = routeProbeTimeout + 200*time.Millisecond
	// silentProbeTimeout は、返事をしない相手を待ち終えるのを確かめるテストの、認証テストの上限である。
	silentProbeTimeout = 300 * time.Millisecond
	// probeEndLimit は、上限で終わらない認証テストを、テストの側で待ち終える長さである。
	probeEndLimit = 10 * time.Second
)

// slowRoute は、起動に routeStartTime かかる VPN ルートである。待つのをやめさせられたら、その理由で失敗する。
func slowRoute(ctx context.Context, _, address string) (net.Conn, error) {
	select {
	case <-time.After(routeStartTime):
		return (&net.Dialer{}).DialContext(ctx, "tcp", address)
	case <-ctx.Done():
		return nil, context.Cause(ctx)
	}
}

func instantRoute(ctx context.Context, _, address string) (net.Conn, error) {
	return (&net.Dialer{}).DialContext(ctx, "tcp", address)
}

// probeWithinTest は、上限で終わらない認証テストがテスト全体を止めないように、終わりを待つ。
func probeWithinTest(t *testing.T, dialer sshclient.Dialer, target sshclient.Target) error {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	finished := make(chan error, 1)
	go func() {
		_, err := dialer.Probe(ctx, target)
		finished <- err
	}()
	select {
	case err := <-finished:
		return err
	case <-time.After(probeEndLimit):
		cancel()
		<-finished
		t.Fatal("the authentication test was still running long after its timeout")
		return nil
	}
}

// ルートの起動と承認には、認証テストの上限と ConnectTimeout のどちらより長くかかることがある。ルートの側が自分の
// 上限で待つので、ターミナルの接続と同じく、ルートができてから数える。
func TestProbeDoesNotCountTheTimeTheVPNRouteTakesToStart(t *testing.T) {
	for _, test := range []struct {
		name string
		// route は、VPN ルートを最初のホップにした接続を組み立てる。
		route func(target, jump sshclient.Target) sshclient.Target
	}{
		{"the destination goes through the route", func(target, _ sshclient.Target) sshclient.Target {
			target.VPN = "tundra"
			return target
		}},
		{"the jump host goes through the route", func(target, jump sshclient.Target) sshclient.Target {
			jump.VPN = "tundra"
			target.Jump = []sshclient.Target{jump}
			return target
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			path, contents, public := keyPair(t)
			inner := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
			edge := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}, AllowDirectTCPIP: true})
			edge.allow(inner.Address())
			dialer := dialerForServers(sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}, edge, inner)
			dialer.DialVPN = slowRoute
			dialer.ProbeTimeout = routeProbeTimeout
			target, jump := targetWith(inner, path), targetWith(edge, path)
			target.Timeout, jump.Timeout = routeProbeTimeout, routeProbeTimeout

			probe, err := dialer.Probe(context.Background(), test.route(target, jump))

			if err != nil {
				t.Fatalf("Probe = %v", err)
			}
			if probe.Method != "publickey" {
				t.Errorf("method = %q, want publickey", probe.Method)
			}
		})
	}
}

// ConnectTimeout は、ターミナルの接続と同じく認証には掛けない。
func TestProbeDoesNotCountTheTimeTheServerTakesToAuthenticateAgainstConnectTimeout(t *testing.T) {
	const connectTimeout = 300 * time.Millisecond
	server := newTestServer(t, serverOptions{
		Password: "hunter2",
		// sleep-allowed: 偽のサーバーが、ConnectTimeout より長くかけてパスワードを確かめる。
		BeforePasswordReply: func() { time.Sleep(2 * connectTimeout) },
	})
	target := targetWith(server)
	target.Timeout = connectTimeout
	auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return "hunter2", true }}

	if _, err := dialerFor(t, server, auth).Probe(context.Background(), target); err != nil {
		t.Fatalf("Probe = %v", err)
	}
}

// 認証テストには途中で答える人がいない。認証の返事をしない相手でも、上限で終わる。
func TestProbeEndsAtItsTimeoutWhenTheServerNeverAnswersTheAuthentication(t *testing.T) {
	for _, vpn := range []string{"", "tundra"} {
		t.Run("vpn="+vpn, func(t *testing.T) {
			answer := make(chan struct{})
			t.Cleanup(func() { close(answer) })
			server := newTestServer(t, serverOptions{Password: "hunter2", BeforePasswordReply: func() { <-answer }})
			dialer := dialerFor(t, server, sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return "hunter2", true }})
			dialer.DialVPN = instantRoute
			dialer.ProbeTimeout = silentProbeTimeout
			target := targetWith(server)
			target.VPN = vpn

			if err := probeWithinTest(t, dialer, target); !errors.Is(err, context.DeadlineExceeded) {
				t.Fatalf("Probe = %v, want the timeout", err)
			}
		})
	}
}

// 踏み台から次の接続先への TCP 接続を待つあいだに上限が来ても、取り消しではなくタイムアウトとして返す。
func TestProbeReportsATimeoutWhenTheJumpHostBehindAVPNNeverReachesTheDestination(t *testing.T) {
	path, contents, public := keyPair(t)
	inner := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
	giveUp := make(chan struct{})
	t.Cleanup(func() { close(giveUp) })
	edge := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public}, AllowDirectTCPIP: true,
		Reached: map[string]func() net.Conn{inner.Address(): func() net.Conn { <-giveUp; return nil }},
	})
	dialer := dialerForServers(sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}, edge, inner)
	dialer.DialVPN = instantRoute
	dialer.ProbeTimeout = silentProbeTimeout
	target, jump := targetWith(inner, path), targetWith(edge, path)
	jump.VPN = "tundra"
	target.Jump = []sshclient.Target{jump}

	if err := probeWithinTest(t, dialer, target); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Probe = %v, want the timeout", err)
	}
}

// ユーザーが停止したら、ルートの側も待つのをやめる。やめないと、起動の途中のコンテナが残る。
func TestCancellingAProbeStopsTheVPNRouteItIsWaitingFor(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
	dialer := dialerFor(t, server, sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }})
	starting, abandoned := make(chan struct{}), make(chan struct{})
	dialer.DialVPN = func(ctx context.Context, _, _ string) (net.Conn, error) {
		close(starting)
		<-ctx.Done()
		close(abandoned)
		return nil, ctx.Err()
	}
	target := targetWith(server, path)
	target.VPN = "tundra"
	ctx, stop := context.WithCancel(context.Background())
	finished := make(chan error, 1)
	go func() {
		_, err := dialer.Probe(ctx, target)
		finished <- err
	}()
	<-starting

	stop()

	<-abandoned
	if err := <-finished; !errors.Is(err, context.Canceled) {
		t.Fatalf("Probe = %v, want the cancellation", err)
	}
}
