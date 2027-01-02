package sshclient_test

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// echoServer は、届いたバイト列に印を付けて返す本物の TCP 受け口である。
//
// これが転送の向こう側になる。端から端まで見る。設定に書いたポートへ
// 接続して送ったバイト列が、SSH のチャンネルを通ってここへ届くことを確かめる。
func echoServer(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer func() { _ = conn.Close() }()
				buffer := make([]byte, 256)
				read, err := conn.Read(buffer)
				if err != nil {
					return
				}
				_, _ = conn.Write(append([]byte("echo:"), buffer[:read]...))
			}()
		}
	}()
	return listener.Addr().String()
}

// forwardingSession は、その転送を持つセッションを一本開く。
func forwardingSession(t *testing.T, forwards []sshclient.ForwardSpec) (terminal.Process, *testServer) {
	t.Helper()
	process, server, _ := forwardingSessionWithLog(t, forwards)
	return process, server
}

// forwardingSessionWithLog は、forwardingSession と同じセッションを開き、シェルが
// 出力を始めるまでにターミナルへ出た接続ログも返す。
func forwardingSessionWithLog(t *testing.T, forwards []sshclient.ForwardSpec) (terminal.Process, *testServer, string) {
	t.Helper()
	return openForwardingSession(t, serverOptions{AllowDirectTCPIP: true}, forwards)
}

// openForwardingSession は、options の転送の扱いをするサーバーへ、その転送を持つセッションを一本開く。
func openForwardingSession(t *testing.T, options serverOptions, forwards []sshclient.ForwardSpec) (terminal.Process, *testServer, string) {
	t.Helper()
	path, contents, public := keyPair(t)
	options.AcceptKeys = []ssh.PublicKey{public}
	options.Reached = map[string]func() net.Conn{}
	options.OnShell = func(channel ssh.Channel) {
		_, _ = io.WriteString(channel, "ready\r\n")
		_, _ = io.Copy(io.Discard, channel)
	}
	server := newTestServer(t, options)
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	target := targetWith(server, path)
	target.Forwards = forwards

	process, err := dialerFor(t, server, auth).Open(
		context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = process.Close() })
	connectionLog := readUntil(t, process, "ready")
	return process, server, connectionLog
}

// freePort は、いま誰も使っていないポートを返す。
func freePort(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	_, port, err := net.SplitHostPort(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	_ = listener.Close()
	return port
}

func TestALocalForwardCarriesBytesToTheRemoteDestination(t *testing.T) {
	destination := echoServer(t)
	port := freePort(t)

	process, server := forwardingSession(t, []sshclient.ForwardSpec{{
		Kind: terminal.ForwardLocal, ListenPort: port, To: destination,
	}})
	server.allow(destination)

	conn, err := net.Dial("tcp", "127.0.0.1:"+port)
	if err != nil {
		t.Fatalf("the forwarded port is not open: %v", err)
	}
	defer func() { _ = conn.Close() }()

	if _, err := conn.Write([]byte("through the tunnel")); err != nil {
		t.Fatal(err)
	}
	answer := make([]byte, 256)
	_ = conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	read, err := conn.Read(answer)
	if err != nil {
		t.Fatalf("nothing came back: %v", err)
	}
	if got := string(answer[:read]); got != "echo:through the tunnel" {
		t.Fatalf("the far side received %q", got)
	}
	// 転送は一覧に出る。開いていることが見えないまま開かない。
	forwards := process.(terminal.Forwarder).Forwards()
	if len(forwards) != 1 || forwards[0].Problem != "" || forwards[0].To != destination {
		t.Fatalf("forwards = %#v", forwards)
	}
}

// ポートが埋まっているのは普通の出来事である。その転送だけが失敗し、
// 接続は続く。
func TestABindFailureDoesNotEndTheSession(t *testing.T) {
	taken, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = taken.Close() }()
	_, port, err := net.SplitHostPort(taken.Addr().String())
	if err != nil {
		t.Fatal(err)
	}

	process, _ := forwardingSession(t, []sshclient.ForwardSpec{{
		Kind: terminal.ForwardLocal, ListenPort: port, To: "10.0.0.5:80",
	}})

	forwards := process.(terminal.Forwarder).Forwards()
	if len(forwards) != 1 || forwards[0].Problem != terminal.ForwardProblemAddressInUse {
		t.Fatalf("forwards = %#v, want the port in use recorded as %q", forwards, terminal.ForwardProblemAddressInUse)
	}
	// セッションは実行中。ポートひとつのためにコンソールを失わない。
	if _, err := process.Write([]byte("still here\r")); err != nil {
		t.Fatalf("the session died with the forward: %v", err)
	}
}

// 転送を開いたことと開けなかったことは、画面のターミナルと sshc ssh に同じ
// 接続ログの日本語の行（[sshc] で始まる）で出る。
func TestTheConnectionLogSaysWhichForwardsOpenedAndWhichDidNot(t *testing.T) {
	taken, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = taken.Close() }()
	_, takenPort, err := net.SplitHostPort(taken.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	localPort := freePort(t)
	dynamicPort := freePort(t)

	_, _, connectionLog := forwardingSessionWithLog(t, []sshclient.ForwardSpec{
		{Kind: terminal.ForwardLocal, ListenPort: localPort, To: "10.0.0.5:80"},
		{Kind: terminal.ForwardDynamic, ListenPort: dynamicPort},
		{Kind: terminal.ForwardLocal, ListenPort: takenPort, To: "10.0.0.6:80"},
		{Kind: terminal.ForwardRemote, ListenPort: "9080", To: "127.0.0.1:3000"},
	})

	for _, line := range []string{
		"[sshc] ポート転送を開始しました：127.0.0.1:" + localPort + " → 10.0.0.5:80\r\n",
		"[sshc] ポート転送を開始しました：127.0.0.1:" + dynamicPort + "（SOCKS5プロキシ）\r\n",
		"[sshc] 127.0.0.1:" + takenPort + "のポート転送を開始できませんでした：ローカルのポートはすでに使われています。\r\n",
		"[sshc] SSH接続先の127.0.0.1:9080のポート転送を開始できませんでした：SSHサーバーが待ち受けを拒否しました。" +
			"接続先のポートの使用状況と、sshdのAllowTcpForwardingとPermitListenを確認してください。\r\n",
	} {
		if !strings.Contains(connectionLog, line) {
			t.Errorf("the connection log does not have %q: %q", line, connectionLog)
		}
	}
}

// 閉じ忘れたポートは、そのプロセスが終了するまで埋まる。
func TestClosingTheSessionReleasesTheForwardedPort(t *testing.T) {
	port := freePort(t)
	process, _ := forwardingSession(t, []sshclient.ForwardSpec{{
		Kind: terminal.ForwardLocal, ListenPort: port, To: "10.0.0.5:80",
	}})

	if conn, err := net.Dial("tcp", "127.0.0.1:"+port); err != nil {
		t.Fatalf("the forwarded port is not open: %v", err)
	} else {
		_ = conn.Close()
	}

	if err := process.Close(); err != nil {
		t.Fatal(err)
	}
	// portReleaseLimit は、セッションを閉じてから、転送のポートが空くまで待つ上限である。空けば
	// すぐ返るので、混んだ CI でも足りる長さを取る。
	const portReleaseLimit = 10 * time.Second
	if !testwait.ReachedWithin(portReleaseLimit, func() bool {
		listener, err := net.Listen("tcp", "127.0.0.1:"+port)
		if err != nil {
			return false
		}
		_ = listener.Close()
		return true
	}) {
		t.Fatal("the port is still held after the session closed")
	}
}

func TestATemporaryForwardCanBeAddedAndStoppedWithoutClosingTheSession(t *testing.T) {
	destination := echoServer(t)
	port := freePort(t)
	process, server := forwardingSession(t, nil)
	server.allow(destination)

	controller := process.(terminal.ForwardController)
	forward, err := controller.StartForward(context.Background(), terminal.ForwardRequest{Kind: terminal.ForwardLocal, ListenPort: port, Destination: destination})
	if err != nil {
		t.Fatal(err)
	}
	if forward.ID == "" || !forward.Temporary || forward.Listen != "127.0.0.1:"+port {
		t.Fatalf("forward = %#v", forward)
	}
	if conn, err := net.Dial("tcp", forward.Listen); err != nil {
		t.Fatalf("temporary forward is not listening: %v", err)
	} else {
		_ = conn.Close()
	}

	if err := controller.StopForward(forward.ID); err != nil {
		t.Fatal(err)
	}
	if got := process.(terminal.Forwarder).Forwards(); len(got) != 0 {
		t.Fatalf("forwards after stop = %#v", got)
	}
	if listener, err := net.Listen("tcp", forward.Listen); err != nil {
		t.Fatalf("stopped port is still occupied: %v", err)
	} else {
		_ = listener.Close()
	}
	if _, err := process.Write([]byte("still connected\r")); err != nil {
		t.Fatalf("stopping the forward ended the terminal: %v", err)
	}
}

// 保存した転送は、ポートが空けば、接続し直さなくても同じ項目のまま開ける。
func TestASavedForwardThatFailedCanBeStartedAgainOnTheSameSession(t *testing.T) {
	destination := echoServer(t)
	taken, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = taken.Close() }()
	_, port, err := net.SplitHostPort(taken.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	otherPort := freePort(t)
	process, server := forwardingSession(t, []sshclient.ForwardSpec{
		{Kind: terminal.ForwardLocal, ListenPort: port, To: destination},
		{Kind: terminal.ForwardDynamic, ListenPort: otherPort},
	})
	server.allow(destination)
	controller := process.(terminal.ForwardController)
	failed := process.(terminal.Forwarder).Forwards()[0]

	refused, err := controller.RetryForward(failed.ID)
	if err == nil || refused.Problem != terminal.ForwardProblemAddressInUse {
		t.Fatalf("retry with the port still taken = %#v, %v", refused, err)
	}
	if got := process.(terminal.Forwarder).Forwards(); len(got) != 2 || got[0] != failed {
		t.Fatalf("forwards after a failed retry = %#v, want the failed one unchanged", got)
	}

	_ = taken.Close()
	if _, err := controller.RetryForward(failed.ID); err != nil {
		t.Fatal(err)
	}
	opened := failed
	opened.Problem = ""
	if got := process.(terminal.Forwarder).Forwards(); len(got) != 2 || got[0] != opened {
		t.Fatalf("forwards after the retry = %#v, want %#v in the same place", got, opened)
	}
	connection := remoteForwardDial(t, "127.0.0.1:"+port)
	if _, err := io.WriteString(connection, "again"); err != nil {
		t.Fatal(err)
	}
	answer := make([]byte, len("echo:again"))
	if _, err := io.ReadFull(connection, answer); err != nil || string(answer) != "echo:again" {
		t.Fatalf("answer through the forward = %q, %v", answer, err)
	}

	// もう一度求めても、開いている転送はそのままにする（一覧が古い、ほかの画面からの操作）。
	if again, err := controller.RetryForward(failed.ID); err != nil || again != opened {
		t.Fatalf("retry of an open forward = %#v, %v", again, err)
	}
	if err := controller.StopForward(failed.ID); err != nil {
		t.Fatalf("a forward started again cannot be stopped: %v", err)
	}
	if _, err := controller.RetryForward(failed.ID); !errors.Is(err, terminal.ErrForwardNotFound) {
		t.Fatalf("retry of a stopped forward = %v", err)
	}
}

func TestATemporaryForwardBindFailureLeavesNoPhantomEntry(t *testing.T) {
	taken, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = taken.Close() }()
	_, port, err := net.SplitHostPort(taken.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	process, _ := forwardingSession(t, nil)
	controller := process.(terminal.ForwardController)
	if _, err := controller.StartForward(context.Background(), terminal.ForwardRequest{Kind: terminal.ForwardDynamic, ListenPort: port}); err == nil {
		t.Fatal("occupied port was accepted")
	}
	if got := process.(terminal.Forwarder).Forwards(); len(got) != 0 {
		t.Fatalf("failed temporary forward was listed: %#v", got)
	}
}

func TestADynamicForwardSpeaksSOCKS5Connect(t *testing.T) {
	destination := echoServer(t)
	port := freePort(t)

	_, server := forwardingSession(t, []sshclient.ForwardSpec{{
		Kind: terminal.ForwardDynamic, ListenPort: port,
	}})
	server.allow(destination)

	conn, err := net.Dial("tcp", "127.0.0.1:"+port)
	if err != nil {
		t.Fatalf("the SOCKS port is not open: %v", err)
	}
	defer func() { _ = conn.Close() }()
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))

	if _, err := conn.Write([]byte{0x05, 0x01, 0x00}); err != nil {
		t.Fatal(err)
	}
	greeting := make([]byte, 2)
	if _, err := io.ReadFull(conn, greeting); err != nil {
		t.Fatal(err)
	}
	if greeting[0] != 0x05 || greeting[1] != 0x00 {
		t.Fatalf("greeting = %v", greeting)
	}

	host, portText, err := net.SplitHostPort(destination)
	if err != nil {
		t.Fatal(err)
	}
	request := []byte{0x05, 0x01, 0x00, 0x03, byte(len(host))}
	request = append(request, host...)
	number := make([]byte, 2)
	value, err := net.LookupPort("tcp", portText)
	if err != nil {
		t.Fatal(err)
	}
	binary.BigEndian.PutUint16(number, uint16(value))
	request = append(request, number...)
	if _, err := conn.Write(request); err != nil {
		t.Fatal(err)
	}
	reply := make([]byte, 10)
	if _, err := io.ReadFull(conn, reply); err != nil {
		t.Fatal(err)
	}
	if reply[1] != 0x00 {
		t.Fatalf("SOCKS refused with %d", reply[1])
	}

	if _, err := conn.Write([]byte("socks payload")); err != nil {
		t.Fatal(err)
	}
	answer := make([]byte, 256)
	read, err := conn.Read(answer)
	if err != nil {
		t.Fatalf("nothing came back: %v", err)
	}
	if got := string(answer[:read]); got != "echo:socks payload" {
		t.Fatalf("the far side received %q", got)
	}
}

// CONNECT だけを受ける。持たない機能を受け付けて暗黙に失敗するより断る。
func TestADynamicForwardRefusesCommandsItDoesNotHave(t *testing.T) {
	port := freePort(t)
	forwardingSession(t, []sshclient.ForwardSpec{{Kind: terminal.ForwardDynamic, ListenPort: port}})

	conn, err := net.Dial("tcp", "127.0.0.1:"+port)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.Close() }()
	_ = conn.SetDeadline(time.Now().Add(10 * time.Second))

	if _, err := conn.Write([]byte{0x05, 0x01, 0x00}); err != nil {
		t.Fatal(err)
	}
	if _, err := io.ReadFull(conn, make([]byte, 2)); err != nil {
		t.Fatal(err)
	}
	// BIND を頼む。
	if _, err := conn.Write([]byte{0x05, 0x02, 0x00, 0x01, 127, 0, 0, 1, 0x00, 0x50}); err != nil {
		t.Fatal(err)
	}
	reply := make([]byte, 10)
	if _, err := io.ReadFull(conn, reply); err != nil {
		t.Fatal(err)
	}
	if reply[1] == 0x00 {
		t.Fatal("BIND was accepted")
	}
}

// 転送先へ接続できないのは、その 1 本の問題である。listener は実行中。
//
// 転送先は、閉じたローカルのポートにする。すぐに断られ、どの環境でも答える相手がいない。私用の IP アドレス
// （10.0.0.5 など）は、CI のネットワークでは実在する相手が答えることがある。
func TestAnUnreachableDestinationLeavesTheListenerOpen(t *testing.T) {
	port := freePort(t)
	forwardingSession(t, []sshclient.ForwardSpec{{
		Kind: terminal.ForwardLocal, ListenPort: port, To: "127.0.0.1:" + freePort(t),
	}})

	for attempt := 0; attempt < 2; attempt++ {
		conn, err := net.Dial("tcp", "127.0.0.1:"+port)
		if err != nil {
			t.Fatalf("attempt %d: the listener died: %v", attempt, err)
		}
		_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
		if _, err := conn.Read(make([]byte, 1)); err == nil {
			t.Errorf("attempt %d: a connection to nowhere returned data", attempt)
		}
		_ = conn.Close()
	}
}

func TestForwardSpecificationsAreReadTheWayOpenSSHWritesThem(t *testing.T) {
	for _, test := range []struct {
		value  string
		listen string
		to     string
		folded bool
	}{
		{value: "8080 10.0.0.5:80", listen: "8080", to: "10.0.0.5:80"},
		{value: "127.0.0.1:8080 10.0.0.5:80", listen: "8080", to: "10.0.0.5:80"},
		{value: "localhost:8080 10.0.0.5:80", listen: "8080", to: "10.0.0.5:80"},
		{value: "0.0.0.0:8080 10.0.0.5:80", listen: "8080", to: "10.0.0.5:80", folded: true},
		{value: "[::1]:8080 [fd00::1]:80", listen: "8080", to: "[fd00::1]:80"},
	} {
		spec, err := sshclient.ParseLocalForward(test.value)
		if err != nil {
			t.Errorf("ParseLocalForward(%q) = %v", test.value, err)
			continue
		}
		if spec.ListenPort != test.listen || spec.To != test.to {
			t.Errorf("ParseLocalForward(%q) = %#v", test.value, spec)
		}
		if spec.Bound() != test.folded {
			t.Errorf("ParseLocalForward(%q).Bound() = %v, want %v", test.value, spec.Bound(), test.folded)
		}
	}

	for _, value := range []string{"", "8080", "nonsense here", "0 10.0.0.5:80", "8080 10.0.0.5"} {
		if _, err := sshclient.ParseLocalForward(value); err == nil {
			t.Errorf("ParseLocalForward(%q) was accepted", value)
		}
	}
	if spec, err := sshclient.ParseDynamicForward("1080"); err != nil || spec.ListenPort != "1080" {
		t.Errorf("ParseDynamicForward = %#v, %v", spec, err)
	}
	if _, err := sshclient.ParseDynamicForward("1080 extra"); err == nil {
		t.Error("ParseDynamicForward accepted a destination it cannot use")
	}
	if !strings.Contains(sshclient.LoopbackHost, "127.") {
		t.Error("forwards must bind to loopback")
	}
}

// 鍵そのものは渡らない。渡るのは鍵を使う権利である。リモートが
// auth-agent@openssh.com を開くと、その要求はこのチャンネルを通ってこちらの
// agent へ届く。
func TestAgentForwardingLendsTheAgentToTheRemote(t *testing.T) {
	socket, agentKey := runTestAgent(t, "")
	assertAgentForwarded(t, unixSocketAgent(socket), agentKey)
}

// Windows の OpenSSH agent は named pipe で待つ。転送も unix socket と決め打ちせず、
// 認証と同じ agent の開き方で貸す。
func TestAgentForwardingLendsAnAgentReachedThroughItsOwnTransport(t *testing.T) {
	keyring, agentKey := agentKeyring(t)
	assertAgentForwarded(t, pipeAgent{keyring: keyring}, agentKey)
}

// assertAgentForwarded は、connector の agent をリモートへ貸し、リモートがその鍵を
// 見られることを確かめる。
func assertAgentForwarded(t *testing.T, connector sshclient.AgentConnector, agentKey ssh.Signer) {
	t.Helper()
	path, contents, public := keyPair(t)

	seen := make(chan string, 1)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell: func(channel ssh.Channel) {
			_, _ = io.WriteString(channel, "ready\r\n")
			_, _ = io.Copy(io.Discard, channel)
		},
		OnAgentChannel: func(conn net.Conn) { seen <- firstLentKey(conn) },
	})
	auth := sshclient.Auth{
		ReadFile: func(string) ([]byte, error) { return contents, nil },
		Agent:    connector,
	}
	target := targetWith(server, path)
	target.AgentForward = true

	process, err := dialerFor(t, server, auth).Open(
		context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = process.Close() }()
	connectionLog := readUntil(t, process, "ready")
	if !strings.Contains(connectionLog, "[sshc] ssh-agent転送を開始しました。\r\n") {
		t.Errorf("the connection log does not say the agent is forwarded: %q", connectionLog)
	}

	expectLentKey(t, seen, agentKey)

	forwards := process.(terminal.Forwarder).Forwards()
	if len(forwards) != 1 || forwards[0].Kind != terminal.ForwardAgent || forwards[0].Problem != "" {
		t.Fatalf("forwards = %#v", forwards)
	}
}

// firstLentKey は、リモートの側から、借りた agent に鍵を尋ね、最初の鍵のフィンガープリントを返す。読めなければ空を返す。
func firstLentKey(conn net.Conn) string {
	loaded, err := agent.NewClient(conn).List()
	if err != nil || len(loaded) == 0 {
		return ""
	}
	return ssh.FingerprintSHA256(loaded[0])
}

// expectLentKey は、リモートが借りた agent で見た鍵が want であることを確かめる。
func expectLentKey(t *testing.T, seen <-chan string, want ssh.Signer) {
	t.Helper()
	select {
	case fingerprint := <-seen:
		if fingerprint != ssh.FingerprintSHA256(want.PublicKey()) {
			t.Fatalf("the remote saw %q", fingerprint)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the remote never reached the forwarded agent")
	}
}

// restartableAgent は、同じ宛先で動き直せる agent である。
type restartableAgent struct {
	pipeAgent
	mutex  sync.Mutex
	opened []net.Conn
}

func (a *restartableAgent) Connect(ctx context.Context) (net.Conn, error) {
	conn, err := a.pipeAgent.Connect(ctx)
	if err != nil {
		return nil, err
	}
	a.mutex.Lock()
	defer a.mutex.Unlock()
	a.opened = append(a.opened, conn)
	return conn, nil
}

// restart は、agent が終わって動き直したときと同じく、それまでに開いた接続をすべて切る。次の接続は開ける。
func (a *restartableAgent) restart() {
	a.mutex.Lock()
	defer a.mutex.Unlock()
	for _, conn := range a.opened {
		_ = conn.Close()
	}
	a.opened = nil
}

// 1Password や gpg-agent は、更新や再起動で終わって、同じ宛先で動き直す。開いたままのセッションからも、また使える。
func TestAgentForwardingWorksAgainAfterTheAgentRestarts(t *testing.T) {
	keyring, agentKey := agentKeyring(t)
	lent := &restartableAgent{pipeAgent: pipeAgent{keyring: keyring}}
	seen, reopen := make(chan string, 1), make(chan struct{}, 1)
	t.Cleanup(func() { close(reopen) })
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell:            holdShell,
		OnAgentChannel:     func(conn net.Conn) { seen <- firstLentKey(conn) },
		ReopenAgentChannel: reopen,
	})
	dialer.Auth.Agent = lent
	target.AgentForward = true
	process, err := dialer.Open(context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = process.Close() })
	drain(process)
	expectLentKey(t, seen, agentKey)

	lent.restart()
	reopen <- struct{}{}

	expectLentKey(t, seen, agentKey)
}

// 転送できないことを理由に接続を断らない。
func TestAgentForwardingWithoutAnAgentStillConnects(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell: func(channel ssh.Channel) {
			_, _ = io.WriteString(channel, "ready\r\n")
			_, _ = io.Copy(io.Discard, channel)
		},
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	target := targetWith(server, path)
	target.AgentForward = true

	process, err := dialerFor(t, server, auth).Open(
		context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = process.Close() }()

	seen := readUntil(t, process, "ready")
	if !strings.Contains(seen, "[sshc] ssh-agent転送を開始できませんでした。接続できるssh-agentがありません。\r\n") {
		t.Errorf("the terminal does not say why the agent was not forwarded: %q", seen)
	}
	forwards := process.(terminal.Forwarder).Forwards()
	if len(forwards) != 1 || forwards[0].Problem != terminal.ForwardProblemAgentUnreachable {
		t.Fatalf("forwards = %#v, want the reason recorded as %q", forwards, terminal.ForwardProblemAgentUnreachable)
	}
	// agent の転送は、シェルを始める前に求めるものなので、このセッションでは開き直せない。
	if _, err := process.(terminal.ForwardController).RetryForward(forwards[0].ID); !errors.Is(err, terminal.ErrForwardUnavailable) {
		t.Fatalf("retry of the agent forward = %v", err)
	}
}

// multiLineUnreachableAgent は、宛先はあるが開けず、その理由を 2 行で返す agent である。
type multiLineUnreachableAgent struct{}

func (multiLineUnreachableAgent) Address() string { return windowsAgentPipe }

func (multiLineUnreachableAgent) Connect(context.Context) (net.Conn, error) {
	return nil, errors.New("no ssh-agent is reachable from this process\nthe agent pipe is not there")
}

// 転送できなかった理由は、どの行もターミナルの行頭から、接続ログの印を付けて始まる。
// xterm は LF だけでは行頭へ戻らないので、LF のまま書くと表示が階段状に崩れる。
func TestAgentForwardingFailureStartsEveryReasonLineAtTheLeftEdge(t *testing.T) {
	for name, unreachable := range map[string]struct {
		connector sshclient.AgentConnector
		// laterReasonLine は、理由の 2 行目以降としてターミナルに出るはずの行である。
		laterReasonLine string
	}{
		"a socket nobody listens on": {
			connector: unixSocketAgent(filepath.Join(t.TempDir(), "gone.sock")),
		},
		"a reason written on two lines": {
			connector:       multiLineUnreachableAgent{},
			laterReasonLine: "[sshc] the agent pipe is not there\r\n",
		},
	} {
		connector := unreachable.connector
		t.Run(name, func(t *testing.T) {
			path, contents, public := keyPair(t)
			server := newTestServer(t, serverOptions{
				AcceptKeys: []ssh.PublicKey{public},
				OnShell: func(channel ssh.Channel) {
					_, _ = io.WriteString(channel, "ready\r\n")
					_, _ = io.Copy(io.Discard, channel)
				},
			})
			auth := sshclient.Auth{
				ReadFile: func(string) ([]byte, error) { return contents, nil },
				Agent:    connector,
			}
			target := targetWith(server, path)
			target.AgentForward = true

			process, err := dialerFor(t, server, auth).Open(
				context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = process.Close() }()

			seen := readUntil(t, process, "ready")
			if !strings.Contains(seen, "[sshc] ssh-agent転送を開始できませんでした。ssh-agentに接続できません：") {
				t.Fatalf("the terminal does not say why the agent was not forwarded: %q", seen)
			}
			if strings.Contains(strings.ReplaceAll(seen, "\r\n", ""), "\n") {
				t.Errorf("a line of the reason does not return to the left edge: %q", seen)
			}
			if !strings.Contains(seen, unreachable.laterReasonLine) {
				t.Errorf("a later line of the reason is not marked as the connection log: %q", seen)
			}
		})
	}
}

// replyAfterEOFServer は、相手が送信を終える（FIN）まで読み、そのあとで
// 1 度だけ応答を書く受け口である。書き終えてから答えを待つ HTTP client の形。
func replyAfterEOFServer(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer func() { _ = conn.Close() }()
				request, _ := io.ReadAll(conn)
				_, _ = conn.Write(append([]byte("after-eof:"), request...))
			}()
		}
	}()
	return listener.Addr().String()
}

func TestALocalForwardDeliversTheReplyThatFollowsAHalfClose(t *testing.T) {
	destination := replyAfterEOFServer(t)
	port := freePort(t)
	process, server := forwardingSession(t, []sshclient.ForwardSpec{{
		Kind: terminal.ForwardLocal, ListenPort: port, To: destination,
	}})
	defer func() { _ = process.Close() }()
	server.allow(destination)

	conn, err := net.Dial("tcp", "127.0.0.1:"+port)
	if err != nil {
		t.Fatalf("the forwarded port is not open: %v", err)
	}
	defer func() { _ = conn.Close() }()
	if _, err := conn.Write([]byte("request")); err != nil {
		t.Fatal(err)
	}
	if err := conn.(*net.TCPConn).CloseWrite(); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	answer, err := io.ReadAll(conn)
	if err != nil {
		t.Fatalf("the reply after the half-close was lost: %v", err)
	}
	if got := string(answer); got != "after-eof:request" {
		t.Fatalf("the reply after the half-close was %q", got)
	}
}

// countingAgent は、開いている agent 接続の数を数える test agent である。
type countingAgent struct {
	mutex              sync.Mutex
	open               int
	connectionsChanged chan struct{}
}

func (a *countingAgent) serve(t *testing.T) string {
	t.Helper()
	// Socket dialing can return before Accept runs. Tests wait for the agent's
	// own observation instead of treating the SSH shell's readiness as one.
	a.connectionsChanged = make(chan struct{}, 1)
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	keyring := agent.NewKeyring()
	if err := keyring.Add(agent.AddedKey{PrivateKey: private}); err != nil {
		t.Fatal(err)
	}
	socketDirectory, err := os.MkdirTemp("", "sshc-agent")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(socketDirectory) })
	socket := filepath.Join(socketDirectory, "s")
	listener, err := net.Listen("unix", socket)
	if err != nil {
		t.Fatalf("listen on %q: %v", socket, err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			a.changeOpenConnections(1)
			go func() {
				defer conn.Close()
				_ = agent.ServeAgent(keyring, conn)
				a.changeOpenConnections(-1)
			}()
		}
	}()
	return socket
}

func (a *countingAgent) changeOpenConnections(delta int) {
	a.mutex.Lock()
	a.open += delta
	a.mutex.Unlock()
	select {
	case a.connectionsChanged <- struct{}{}:
	default:
	}
}

func (a *countingAgent) openConnections() int {
	a.mutex.Lock()
	defer a.mutex.Unlock()
	return a.open
}

func (a *countingAgent) waitForConnections(t *testing.T, want int) {
	t.Helper()
	// Bound a broken test without adding a delay to successful transitions.
	const agentConnectionTestTimeout = 5 * time.Second
	ctx, cancel := context.WithTimeout(t.Context(), agentConnectionTestTimeout)
	defer cancel()
	for a.openConnections() != want {
		select {
		case <-a.connectionsChanged:
		case <-ctx.Done():
			t.Fatalf("agent connections = %d, want %d: %v", a.openConnections(), want, ctx.Err())
		}
	}
}

func TestClosingTheSessionReleasesTheForwardedAgentSocket(t *testing.T) {
	agentServer := &countingAgent{}
	socket := agentServer.serve(t)
	lent := make(chan string, 1)
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: holdShell,
		// リモートのプログラムが、借りた agent のチャンネルを開いたままにする。
		OnAgentChannel: func(conn net.Conn) {
			lent <- firstLentKey(conn)
			<-t.Context().Done()
		},
	})
	dialer.Auth.Agent = unixSocketAgent(socket)
	target.AgentForward = true

	process, err := dialer.Open(context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = process.Close() })
	drain(process)
	select {
	case fingerprint := <-lent:
		if fingerprint == "" {
			t.Fatal("the remote could not read a key from the forwarded agent")
		}
	case <-time.After(testwait.Limit):
		t.Fatal("the remote never reached the forwarded agent")
	}
	// 認証と、始める前の確認に使った接続は閉じていて、残るのはチャンネルの1本だけになる。
	agentServer.waitForConnections(t, 1)
	if err := process.Close(); err != nil {
		t.Fatal(err)
	}
	agentServer.waitForConnections(t, 0)
}

// 0 を求めると、このマシンが空いているポートを選び、選んだポートを待ち受けとして答える。
// 実行先の転送を、このマシンのエンジンが取り次ぐときに使う。
func TestATemporaryForwardOnPortZeroListensOnAFreePortAndReportsIt(t *testing.T) {
	destination := echoServer(t)
	process, server := forwardingSession(t, nil)
	server.allow(destination)

	controller := process.(terminal.ForwardController)
	forward, err := controller.StartForward(context.Background(), terminal.ForwardRequest{Kind: terminal.ForwardLocal, ListenPort: "0", Destination: destination})
	if err != nil {
		t.Fatal(err)
	}
	host, port, err := net.SplitHostPort(forward.Listen)
	if err != nil || host != "127.0.0.1" || port == "0" {
		t.Fatalf("forward listens on %q, want a free port on 127.0.0.1", forward.Listen)
	}
	if conn, err := net.Dial("tcp", forward.Listen); err != nil {
		t.Fatalf("the chosen port is not open: %v", err)
	} else {
		_ = conn.Close()
	}
	if _, err := controller.StartForward(context.Background(), terminal.ForwardRequest{Kind: terminal.ForwardRemote, ListenPort: "0", Destination: destination}); err == nil {
		t.Fatal("a remote forward on port 0 was accepted; the server would choose a port this machine cannot report")
	}
}
