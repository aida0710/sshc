package sshclient_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
	"testing/iotest"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/knownhosts"
	"sshc/internal/sshclient"
	"sshc/internal/testwait"
	"sshc/internal/textencoding"
)

// streamSetup は、この検査が繰り返す組み立てをひとつにまとめる。
//
// 鍵はサーバーより先に作る。受け付ける鍵は ssh.ServerConfig を組んだ時点で
// 決まるので、あとから足しても認証は通らない。ハンドシェイクそのものが失敗する。
func streamSetup(
	t *testing.T, options serverOptions,
) (*testServer, sshclient.Dialer, sshclient.Target) {
	t.Helper()
	path, signer := writeKey(t, t.TempDir(), "id_ed25519", nil)
	options.AcceptKeys = append(options.AcceptKeys, signer.PublicKey())
	server := newTestServer(t, options)
	return server, dialerFor(t, server, sshclient.Auth{}), targetWith(server, path)
}

// stdout と stderr は分かれて届く。混ざれば、出力を集めた側はコマンドの
// 結果と診断を区別できない。対話セッションがこれを一本にまとめているのはターミナルが
// ひとつだからで、ターミナルが無いここではその理由が無い。
func TestStreamKeepsTheTwoOutputsApart(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(channel ssh.Channel) {
			_, _ = io.WriteString(channel, "this is the answer\n")
			_, _ = io.WriteString(channel.Stderr(), "this is the diagnosis\n")
		},
	})
	var out, errOut bytes.Buffer

	code, err := dialer.Stream(context.Background(), target, "echo",
		sshclient.Streams{Out: &out, Err: &errOut})

	if err != nil {
		t.Fatalf("stream: %v", err)
	}
	if code != 0 {
		t.Errorf("exit = %d, want 0", code)
	}
	if out.String() != "this is the answer\n" {
		t.Errorf("stdout = %q", out.String())
	}
	if errOut.String() != "this is the diagnosis\n" {
		t.Errorf("stderr = %q", errOut.String())
	}
}

func TestStreamConvertsTheSavedEncodingInsideSSH(t *testing.T) {
	var received []byte
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(channel ssh.Channel) {
			received, _ = io.ReadAll(channel)
			_, _ = channel.Write([]byte{0x8e, 0xf3, 0x90, 0x4d})
		},
	})
	target.Encoding = textencoding.ShiftJIS
	var output bytes.Buffer

	code, err := dialer.Stream(context.Background(), target, "legacy",
		sshclient.Streams{In: strings.NewReader("送信"), Out: &output, Err: io.Discard})
	if err != nil || code != 0 {
		t.Fatalf("Stream = %d, %v", code, err)
	}
	wantInput := []byte{0x91, 0x97, 0x90, 0x4d}
	if !bytes.Equal(received, wantInput) {
		t.Fatalf("wire input = %x, want %x", received, wantInput)
	}
	if got := output.String(); got != "受信" {
		t.Fatalf("local output = %q", got)
	}
}

func TestStreamAnnouncesTheLocalProxyCommandOnStderr(t *testing.T) {
	server, dialer, target := streamSetup(t, serverOptions{})
	target.ProxyCommand = relayCommand(t, server.Address())
	var errOut bytes.Buffer
	if _, err := dialer.Stream(context.Background(), target, "true", sshclient.Streams{
		Out: io.Discard, Err: &errOut,
	}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(errOut.String(), "ProxyCommand") || !strings.Contains(errOut.String(), target.ProxyCommand) {
		t.Fatalf("stderr did not announce local ProxyCommand: %q", errOut.String())
	}
}

func TestStreamHonoursTheConfiguredConnectionLog(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{})
	dialer.Verbosity = func() connectionlog.Level { return connectionlog.Full }
	var errOut bytes.Buffer
	if _, err := dialer.Stream(context.Background(), target, "true", sshclient.Streams{
		Out: io.Discard, Err: &errOut,
	}); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(errOut.String(), "接続ログ：すべて（-vvv）") ||
		!strings.Contains(errOut.String(), "認証方式を試します：publickey") {
		t.Fatalf("configured connection log did not reach stderr: %q", errOut.String())
	}
}

// 終了コードは結果であって失敗ではない。相手が応答したのだから、その結果を
// そのまま返す。error にしてしまうと、呼び出し側は「走らなかった」と「走って
// 失敗した」を区別できない。
func TestStreamReportsTheRemoteExitStatusWithoutCallingItAnError(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{ExitCode: 3})

	code, err := dialer.Stream(context.Background(), target, "false",
		sshclient.Streams{Out: io.Discard, Err: io.Discard})

	if err != nil {
		t.Fatalf("a command that exited 3 was reported as a failure: %v", err)
	}
	if code != 3 {
		t.Errorf("exit = %d, want 3", code)
	}
}

// 相手のシェルが受け取るのは、渡した一本の文字列である。こちらで引用を
// 付け直さないので、サーバーに届く文字列は打たれたものと同じでなければならない。
func TestStreamHandsTheCommandOverUnchanged(t *testing.T) {
	server, dialer, target := streamSetup(t, serverOptions{})
	const command = `go test ./... -run 'Test[A-Z]' 2>&1`

	if _, err := dialer.Stream(context.Background(), target, command,
		sshclient.Streams{Out: io.Discard, Err: io.Discard}); err != nil {
		t.Fatalf("stream: %v", err)
	}

	if got := server.Command(); got != command {
		t.Errorf("the server was asked to run %q, want %q", got, command)
	}
}

// ターミナルを要求しない。要求すれば相手の出力に画面制御が混ざり、集めた側が
// 読めなくなる。
func TestStreamNeverAsksForATerminal(t *testing.T) {
	server, dialer, target := streamSetup(t, serverOptions{})

	if _, err := dialer.Stream(context.Background(), target, "hostname",
		sshclient.Streams{Out: io.Discard, Err: io.Discard}); err != nil {
		t.Fatalf("stream: %v", err)
	}

	if term, _ := server.PTY(); term != "" {
		t.Errorf("a pseudo terminal was requested with TERM=%q", term)
	}
}

// 未知のホスト鍵を暗黙に受け入れない。尋ねる相手が居ない実行が、信頼を
// 増やしてはならない。
func TestStreamRefusesAnUnknownHostInsteadOfTrustingIt(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{})
	// 覚えていない状態にする。設定が accept-new でも、この入口は yes で読む。
	target.Strict = "accept-new"
	dialer.HostKeys = sshclient.HostKeys{Read: func(string) ([]byte, error) { return nil, nil }}

	_, err := dialer.Stream(context.Background(), target, "hostname",
		sshclient.Streams{Out: io.Discard, Err: io.Discard})

	if !errors.Is(err, sshclient.ErrHostKeyUnknown) {
		t.Fatalf("err = %v, want ErrHostKeyUnknown", err)
	}
}

func TestStreamRefusesAnUnknownProxyJumpWithoutPersistingIt(t *testing.T) {
	path, contents, public := keyPair(t)
	inner := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
	edge := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public}, AllowDirectTCPIP: true,
	})
	edge.allow(inner.Address())
	written := 0
	dialer := sshclient.Dialer{
		Auth: sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }},
		HostKeys: sshclient.HostKeys{
			Read: func(string) ([]byte, error) {
				return []byte(knownHostsLine("["+inner.Host()+"]:"+inner.Port(), inner.HostKey.PublicKey())), nil
			},
			Add: func(string, knownhosts.Candidate) error { written++; return nil },
		},
	}
	target := targetWith(inner, path)
	jump := targetWith(edge, path)
	jump.Strict = "no"
	target.Jump = []sshclient.Target{jump}

	_, err := dialer.Stream(context.Background(), target, "true",
		sshclient.Streams{Out: io.Discard, Err: io.Discard})
	if !errors.Is(err, sshclient.ErrHostKeyUnknown) {
		t.Fatalf("Stream = %v, want ErrHostKeyUnknown", err)
	}
	if written != 0 {
		t.Fatal("Stream persisted an unknown ProxyJump host key")
	}
}

// 相手が終わるのを永久には待たない。ctx が終わればセッションを閉じる。
// 閉じなければ Ctrl-C を押したユーザーが待たされ続ける。
func TestStreamStopsWhenTheContextIsDone(t *testing.T) {
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	started := make(chan struct{})
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(ssh.Channel) {
			// 何も書かず、終わらない相手を演じる。
			close(started)
			<-release
		},
	})
	ctx, cancel := context.WithCancel(context.Background())

	finished := make(chan error, 1)
	go func() {
		_, err := dialer.Stream(ctx, target, "sleep forever",
			sshclient.Streams{Out: io.Discard, Err: io.Discard})
		finished <- err
	}()
	// コマンドが走り出してから取り消す。接続の途中で取り消すと、動いている
	// ストリームを止める処理ではなく、接続を諦める処理を試すことになる。
	<-started
	cancel()

	select {
	case err := <-finished:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("err = %v, want context.Canceled", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("the cancelled stream never returned")
	}
}

// 走らせるものが無いなら、接続する前に断る。空のコマンドはシェルを開く指示では
// ない。この入口はターミナルを開かないので、それは何も起きないことになる。
func TestStreamRefusesAnEmptyCommandBeforeConnecting(t *testing.T) {
	server, dialer, target := streamSetup(t, serverOptions{})

	code, err := dialer.Stream(context.Background(), target, "",
		sshclient.Streams{Out: io.Discard, Err: io.Discard})

	if err == nil {
		t.Fatal("an empty command was accepted")
	}
	if code != sshclient.RemoteFailureExit {
		t.Errorf("exit = %d, want %d", code, sshclient.RemoteFailureExit)
	}
	if server.ShellRan() {
		t.Error("the server ran something for an empty command")
	}
}

// 標準入力は相手のコマンドのものである。問いの結果を読むためにそこから
// 取れば、コマンドへ渡すはずのものを奪う。
func TestStreamForwardsStandardInputToTheCommand(t *testing.T) {
	received := make(chan string, 1)
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(channel ssh.Channel) {
			contents, _ := io.ReadAll(channel)
			received <- string(contents)
		},
	})

	code, err := dialer.Stream(context.Background(), target, "cat", sshclient.Streams{
		In: strings.NewReader("fed through the pipe"), Out: io.Discard, Err: io.Discard,
	})

	if err != nil {
		t.Fatalf("stream: %v", err)
	}
	if code != 0 {
		t.Errorf("exit = %d, want 0", code)
	}
	select {
	case got := <-received:
		if got != "fed through the pipe" {
			t.Errorf("the command read %q", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the command never received the input")
	}
}

// inputBeyondTheWindow は、SSH のチャンネルが、読まれないまま受け取れる量（2 MiB）を超える標準入力である。コマンドが
// 読まずに終われば、必ず送り残しが出る。
func inputBeyondTheWindow() []byte { return bytes.Repeat([]byte("x"), 4<<20) }

// head や grep -q は、標準入力を読み切らずに終わる。成功したコマンドを、接続の失敗（255）にしない。
func TestStreamReturnsTheExitStatusOfACommandThatStopsReadingItsInput(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(channel ssh.Channel) { _, _ = io.WriteString(channel, "first\n") },
	})
	var out bytes.Buffer

	code, err := dialer.Stream(context.Background(), target, "head -n 1", sshclient.Streams{
		In: bytes.NewReader(inputBeyondTheWindow()), Out: &out, Err: io.Discard,
	})

	if code != 0 || err != nil {
		t.Errorf("Stream = %d, %v, want the remote exit status 0", code, err)
	}
	if out.String() != "first\n" {
		t.Errorf("stdout = %q", out.String())
	}
}

// コマンドは、途中までの入力で成功したように終わる。渡せなかったことを言わないと、欠けた結果を正しいものとして使う。
func TestStreamReportsThatItsInputCouldNotBeRead(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(channel ssh.Channel) { _, _ = io.Copy(io.Discard, channel) },
	})
	unreadable := errors.New("the input could not be read")

	code, err := dialer.Stream(context.Background(), target, "cat", sshclient.Streams{
		In: iotest.ErrReader(unreadable), Out: io.Discard, Err: io.Discard,
	})

	if code != sshclient.RemoteFailureExit || !errors.Is(err, unreadable) {
		t.Errorf("Stream = %d, %v, want %d and the reason", code, err, sshclient.RemoteFailureExit)
	}
}

// コマンドを始める返事の前に接続が切れたときも、ライブラリは io.EOF を返す。始まっていないコマンドを、成功にしない。
func TestStreamReportsAConnectionLostBeforeTheCommandStarts(t *testing.T) {
	var conn net.Conn
	server, dialer, target := streamSetup(t, serverOptions{
		BeforeEnvReply: func() { _ = conn.Close() },
	})
	conn = server.Dial()
	dialer.Dial = func(context.Context, string, string) (net.Conn, error) { return conn, nil }
	target.SetEnv = []sshclient.EnvVar{{Name: "FIXTURE", Value: "1"}}

	code, err := dialer.Stream(context.Background(), target, "true", sshclient.Streams{Out: io.Discard, Err: io.Discard})

	if code != sshclient.RemoteFailureExit || err == nil {
		t.Errorf("Stream = %d, %v, want %d and the reason", code, err, sshclient.RemoteFailureExit)
	}
}

// 非対話であることは、vault に保存済みの認証情報まで使わないという意味では
// ない。追加質問は拒否しつつ、対話接続と同じ password 認証を通す。
func TestStreamUsesAStoredPasswordWithoutConsumingCommandInput(t *testing.T) {
	received := make(chan string, 1)
	server := newTestServer(t, serverOptions{
		Password: "hunter2",
		OnShell: func(channel ssh.Channel) {
			contents, _ := io.ReadAll(channel)
			received <- string(contents)
		},
	})
	auth := sshclient.Auth{Password: func(target sshclient.Target) (string, bool) {
		return "hunter2", target.Alias == "bastion"
	}}
	dialer := dialerFor(t, server, auth)

	code, err := dialer.Stream(context.Background(), targetWith(server), "cat", sshclient.Streams{
		In: strings.NewReader("command input"), Out: io.Discard, Err: io.Discard,
	})

	if err != nil {
		t.Fatalf("Stream = %v", err)
	}
	if code != 0 {
		t.Fatalf("exit = %d, want 0", code)
	}
	select {
	case got := <-received:
		if got != "command input" {
			t.Fatalf("command input = %q", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the remote command never received its standard input")
	}
}

func TestStreamDoesNotReadAStoredPasswordWhenPublicKeySucceeds(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
	passwordReads := 0
	auth := sshclient.Auth{
		ReadFile: func(string) ([]byte, error) { return contents, nil },
		Password: func(sshclient.Target) (string, bool) {
			passwordReads++
			return "unused", true
		},
	}

	code, err := dialerFor(t, server, auth).Stream(
		context.Background(), targetWith(server, path), "true",
		sshclient.Streams{Out: io.Discard, Err: io.Discard},
	)
	if err != nil || code != 0 {
		t.Fatalf("Stream = %d, %v", code, err)
	}
	if passwordReads != 0 {
		t.Fatalf("stored password was read %d time(s) after publickey succeeded", passwordReads)
	}
}

// Ubuntu などが password を keyboard-interactive の単一の非表示質問として
// 提示する場合にも、保存済み結果だけで非対話接続できる。
func TestStreamUsesAStoredPasswordForOneHiddenQuestion(t *testing.T) {
	server := newTestServer(t, serverOptions{
		Keyboard: map[string]string{"Password: ": "hunter2"},
	})
	auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) {
		return "hunter2", true
	}}

	code, err := dialerFor(t, server, auth).Stream(
		context.Background(), targetWith(server), "true",
		sshclient.Streams{Out: io.Discard, Err: io.Discard},
	)

	if err != nil {
		t.Fatalf("Stream = %v", err)
	}
	if code != 0 {
		t.Fatalf("exit = %d, want 0", code)
	}
}

// 非対話接続はhost key方針をyesへ強化するが、それは接続先の変更ではない。
// 保存時のbindingがaccept-new等でも、既知hostへの保存passwordは使える必要がある。
func TestStreamHostKeyHardeningDoesNotInvalidateAStoredPassword(t *testing.T) {
	server := newTestServer(t, serverOptions{Password: "hunter2"})
	target := targetWith(server)
	target.Strict = "accept-new"
	binding := target.AuthenticationBinding()
	auth := sshclient.Auth{Password: func(candidate sshclient.Target) (string, bool) {
		return "hunter2", candidate.AuthenticationBinding() == binding
	}}

	code, err := dialerFor(t, server, auth).Stream(
		context.Background(), target, "true",
		sshclient.Streams{Out: io.Discard, Err: io.Discard},
	)

	if err != nil {
		t.Fatalf("Stream = %v", err)
	}
	if code != 0 {
		t.Fatalf("exit = %d, want 0", code)
	}
}

func TestStreamKeepsStoredPasswordBindingsAcrossAProxyJump(t *testing.T) {
	inner := newTestServer(t, serverOptions{Password: "far-password"})
	edge := newTestServer(t, serverOptions{
		Password: "edge-password", AllowDirectTCPIP: true,
		Reached: map[string]func() net.Conn{inner.Address(): func() net.Conn { return inner.Dial() }},
	})
	target := targetWith(inner)
	target.Alias = "destination"
	target.Strict = "accept-new"
	jump := targetWith(edge)
	jump.Alias = "mesa-jumphost"
	jump.Strict = "no"
	target.Jump = []sshclient.Target{jump}
	bindings := map[string]string{
		target.Alias: target.AuthenticationBinding(),
		jump.Alias:   jump.AuthenticationBinding(),
	}
	passwords := map[string]string{
		target.Alias: "far-password",
		jump.Alias:   "edge-password",
	}
	known := knownHostsLine("["+edge.Host()+"]:"+edge.Port(), edge.HostKey.PublicKey()) +
		knownHostsLine("["+inner.Host()+"]:"+inner.Port(), inner.HostKey.PublicKey())
	dialer := sshclient.Dialer{
		Auth: sshclient.Auth{Password: func(candidate sshclient.Target) (string, bool) {
			password, found := passwords[candidate.Alias]
			return password, found && candidate.AuthenticationBinding() == bindings[candidate.Alias]
		}},
		HostKeys: sshclient.HostKeys{Read: func(string) ([]byte, error) { return []byte(known), nil }},
	}

	code, err := dialer.Stream(context.Background(), target, "hostname",
		sshclient.Streams{Out: io.Discard, Err: io.Discard})

	if err != nil {
		t.Fatalf("Stream = %v", err)
	}
	if code != 0 {
		t.Fatalf("exit = %d, want 0", code)
	}
}

func TestStreamDoesNotPromptAfterAStoredPasswordIsRejected(t *testing.T) {
	server := newTestServer(t, serverOptions{Password: "hunter2"})
	auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) {
		return "stale password", true
	}}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	_, err := dialerFor(t, server, auth).Stream(
		ctx, targetWith(server), "true",
		sshclient.Streams{Out: io.Discard, Err: io.Discard},
	)

	if err == nil {
		t.Fatal("Stream authenticated with a rejected stored password")
	}
	if errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Stream waited for input instead of rejecting the stale password: %v", err)
	}
}

func TestStreamDoesNotAnswerMultipleInteractiveQuestions(t *testing.T) {
	server := newTestServer(t, serverOptions{Keyboard: map[string]string{
		"Password: ": "hunter2", "Verification code: ": "123456",
	}})
	auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) {
		return "hunter2", true
	}}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()

	_, err := dialerFor(t, server, auth).Stream(
		ctx, targetWith(server), "true",
		sshclient.Streams{Out: io.Discard, Err: io.Discard},
	)

	if err == nil {
		t.Fatal("Stream answered a multi-question challenge without a user")
	}
	if errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("Stream waited for answers to a multi-question challenge: %v", err)
	}
}

// 設定した ServerAliveInterval は、この入口でも効く。対話セッションだけが
// 尊重していて、長く暗黙に走るコマンドの側が無視していた。途中の機器に接続を
// 捨てられて困るのは、むしろこちらである。
func TestStreamSendsTheKeepAlivesTheConfigurationAsksFor(t *testing.T) {
	release := make(chan struct{})
	t.Cleanup(func() { close(release) })
	server, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(ssh.Channel) { <-release },
	})
	target.KeepAlive = 50 * time.Millisecond
	target.KeepAliveMax = 100
	ctx, cancel := context.WithCancel(context.Background())

	finished := make(chan struct{})
	go func() {
		defer close(finished)
		_, _ = dialer.Stream(ctx, target, "sleep forever",
			sshclient.Streams{Out: io.Discard, Err: io.Discard})
	}()
	// keepAliveCountLimit は、偽のサーバーにキープアライブが3回届くまで待つ上限である。50ms ごとに
	// 送るので、混んだ CI でも足りる長さを取る。届かなければ、下の検査が届いた回数を報告する。
	const keepAliveCountLimit = 10 * time.Second
	testwait.ReachedWithin(keepAliveCountLimit, func() bool { return server.KeepAlives() >= 3 })
	cancel()
	<-finished

	if got := server.KeepAlives(); got < 3 {
		t.Errorf("the server saw %d keepalives, want the configured interval to keep sending them", got)
	}
}

// 設定していないなら送らない。既定を作らない。OpenSSH も既定では送らず、
// ここで勝手に送り始めると、設定を読んだユーザーの予想と食い違う。
func TestStreamSendsNoKeepAlivesWithoutAnInterval(t *testing.T) {
	server, dialer, target := streamSetup(t, serverOptions{})

	if _, err := dialer.Stream(context.Background(), target, "hostname",
		sshclient.Streams{Out: io.Discard, Err: io.Discard}); err != nil {
		t.Fatalf("stream: %v", err)
	}

	if got := server.KeepAlives(); got != 0 {
		t.Errorf("the server saw %d keepalives without ServerAliveInterval", got)
	}
}
