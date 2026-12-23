package sshclient_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/silentpeer"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// unresponsiveKeepAlive は、応答しない相手を短い時間で切断と判断させる ServerAliveInterval である。黙らせる前の
// 応答は同じプロセスの中から返るので、この間隔でも届く。
const unresponsiveKeepAlive = 200 * time.Millisecond

// routeOptions は、unresponsiveRoute が用意する接続のルートの形である。
type routeOptions struct {
	// throughJumpHost は、踏み台を1つ通すことを表す。黙らせるのは、踏み台までの通信である。
	throughJumpHost bool
	keepAlive       time.Duration
}

// unresponsiveRoute は、途中で相手を黙らせられる接続のルートである。1回だけ接続できる。
type unresponsiveRoute struct {
	dialer sshclient.Dialer
	target sshclient.Target
	// transport は、最初のホップ（踏み台があれば踏み台）への輸送である。
	transport *silentpeer.Conn
	// running は、接続先でシェルかコマンドが動き始めると受け取れる。
	running <-chan struct{}
}

func newUnresponsiveRoute(t *testing.T, options routeOptions) unresponsiveRoute {
	t.Helper()
	path, contents, public := keyPair(t)
	running, release := make(chan struct{}, 1), make(chan struct{})
	t.Cleanup(func() { close(release) })
	last := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		ServeSFTP:  true,
		OnShell: func(ssh.Channel) {
			running <- struct{}{}
			<-release
		},
	})
	first := last
	target := targetWith(last, path)
	target.KeepAlive = options.keepAlive
	known := knownHostsLine("["+last.Host()+"]:"+last.Port(), last.HostKey.PublicKey())
	if options.throughJumpHost {
		first = newTestServer(t, serverOptions{
			AcceptKeys:       []ssh.PublicKey{public},
			AllowDirectTCPIP: true,
			Reached:          map[string]func() net.Conn{last.Address(): func() net.Conn { return last.Dial() }},
		})
		target.Jump = []sshclient.Target{targetWith(first, path)}
		known += knownHostsLine("["+first.Host()+"]:"+first.Port(), first.HostKey.PublicKey())
	}
	transport := silentpeer.Wrap(first.Dial())
	return unresponsiveRoute{
		dialer: sshclient.Dialer{
			Auth:     sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }},
			HostKeys: sshclient.HostKeys{Read: func(string) ([]byte, error) { return []byte(known), nil }},
			Dial:     func(context.Context, string, string) (net.Conn, error) { return transport, nil },
		},
		target: target, transport: transport, running: running,
	}
}

// openShell は、シェルが動くまで待って、そのセッションを返す。
func (r unresponsiveRoute) openShell(t *testing.T) *sshclient.Session {
	t.Helper()
	process, err := r.dialer.Open(context.Background(), r.target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	drain(process)
	if err := awaitReady(process); err != nil {
		t.Fatal(err)
	}
	return process.(*sshclient.Session)
}

// fillTransport は、黙った相手への輸送が詰まるまで、write で書く。
func (r unresponsiveRoute) fillTransport(t *testing.T, write func([]byte) error) {
	t.Helper()
	input := bytes.Repeat([]byte("x"), sshclient.MaxBufferedInput)
	go func() {
		for write(input) == nil {
		}
	}()
	expectReturn(t, func() { <-r.transport.Stuck() })
}

// expectReturn は、do が返るまで待つ。応答しない相手を待ち続けて返らなければ、テストを落とす。
func expectReturn(t *testing.T, do func()) {
	t.Helper()
	returned := make(chan struct{})
	go func() {
		defer close(returned)
		do()
	}()
	select {
	case <-returned:
	case <-time.After(testwait.Limit):
		t.Fatal("still waiting for a peer that does not answer")
	}
}

// forEachRoute は、直接の接続と、踏み台を通す接続のそれぞれで check を走らせる。
func forEachRoute(t *testing.T, check func(*testing.T, bool)) {
	t.Helper()
	t.Run("direct", func(t *testing.T) { check(t, false) })
	t.Run("through a jump host", func(t *testing.T) { check(t, true) })
}

func TestASessionWithAnSFTPChannelIsForcedClosedWhenThePeerStopsAnswering(t *testing.T) {
	forEachRoute(t, func(t *testing.T, throughJumpHost bool) {
		route := newUnresponsiveRoute(t, routeOptions{throughJumpHost: throughJumpHost})
		session := route.openShell(t)
		if err := session.OpenSFTP(); err != nil {
			t.Fatal(err)
		}
		route.transport.Silence()

		expectReturn(t, func() {
			_ = session.ForceClose()
			session.Wait()
		})
	})
}

// 送り側が詰まっていると、チャンネルを閉じる知らせも書けない。踏み台の先の接続を先に閉じようとすると、そこで止まる。
func TestASessionBehindAJumpHostIsForcedClosedWhileItsInputIsStuck(t *testing.T) {
	route := newUnresponsiveRoute(t, routeOptions{throughJumpHost: true})
	session := route.openShell(t)
	route.transport.Silence()
	ctx, stop := context.WithCancel(context.Background())
	defer stop()
	route.fillTransport(t, func(input []byte) error { return session.WriteExact(ctx, input) })

	expectReturn(t, func() {
		_ = session.ForceClose()
		session.Wait()
	})
}

func TestASessionEndsAsLostWhenThePeerStopsAnsweringKeepAlives(t *testing.T) {
	forEachRoute(t, func(t *testing.T, throughJumpHost bool) {
		route := newUnresponsiveRoute(t, routeOptions{throughJumpHost: throughJumpHost, keepAlive: unresponsiveKeepAlive})
		session := route.openShell(t)
		route.transport.Silence()

		expectReturn(t, func() {
			if info := session.Wait(); !info.TransportLost {
				t.Errorf("exit = %+v, want a lost transport", info)
			}
		})
	})
}

func TestASessionBehindAJumpHostEndsAsLostWhenACheckGetsNoAnswer(t *testing.T) {
	route := newUnresponsiveRoute(t, routeOptions{throughJumpHost: true})
	session := route.openShell(t)
	route.transport.Silence()

	if session.CheckTransport(unresponsiveKeepAlive) {
		t.Error("CheckTransport said a silent peer answered")
	}
	expectReturn(t, func() {
		if info := session.Wait(); !info.TransportLost {
			t.Errorf("exit = %+v, want a lost transport", info)
		}
	})
}

func TestASubsystemConnectionClosesWhenThePeerStopsAnswering(t *testing.T) {
	forEachRoute(t, func(t *testing.T, throughJumpHost bool) {
		route := newUnresponsiveRoute(t, routeOptions{throughJumpHost: throughJumpHost})
		connection, err := route.dialer.Connect(context.Background(), route.target)
		if err != nil {
			t.Fatal(err)
		}
		route.transport.Silence()

		expectReturn(t, func() {
			_ = connection.Close()
			_ = connection.Wait()
		})
	})
}

// 踏み台の先へファイルを送っている途中で相手が黙ると、送り側が詰まる。
func TestASubsystemConnectionBehindAJumpHostClosesWhileItsTransferIsStuck(t *testing.T) {
	route := newUnresponsiveRoute(t, routeOptions{throughJumpHost: true})
	connection, err := route.dialer.Connect(context.Background(), route.target)
	if err != nil {
		t.Fatal(err)
	}
	channel, _, err := connection.Client().OpenChannel("session", nil)
	if err != nil {
		t.Fatal(err)
	}
	route.transport.Silence()
	route.fillTransport(t, func(input []byte) error {
		_, err := channel.Write(input)
		return err
	})

	expectReturn(t, func() {
		_ = connection.Close()
		_ = connection.Wait()
	})
}

func TestCancellingACommandReturnsWhenThePeerStopsAnswering(t *testing.T) {
	commands := map[string]func(context.Context, unresponsiveRoute) error{
		"captured output": func(ctx context.Context, route unresponsiveRoute) error {
			_, err := route.dialer.Run(ctx, route.target, sshclient.Command{Line: "wait"})
			return err
		},
		"streamed output": func(ctx context.Context, route unresponsiveRoute) error {
			_, err := route.dialer.Stream(ctx, route.target, "wait", sshclient.Streams{Out: io.Discard, Err: io.Discard})
			return err
		},
	}
	for name, start := range commands {
		t.Run(name, func(t *testing.T) {
			forEachRoute(t, func(t *testing.T, throughJumpHost bool) {
				route := newUnresponsiveRoute(t, routeOptions{throughJumpHost: throughJumpHost})
				ctx, cancel := context.WithCancel(context.Background())
				defer cancel()
				failed := make(chan error, 1)
				go func() { failed <- start(ctx, route) }()
				select {
				case <-route.running:
				case err := <-failed:
					t.Fatalf("the command ended before it was cancelled: %v", err)
				}
				route.transport.Silence()
				cancel()

				expectReturn(t, func() {
					if err := <-failed; !errors.Is(err, context.Canceled) {
						t.Errorf("error = %v, want %v", err, context.Canceled)
					}
				})
			})
		})
	}
}
