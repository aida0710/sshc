package sshclient_test

import (
	"bytes"
	"context"
	"io"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// Short intervals exercise keepalive without slowing down the local SSH fixture.
const diagnosticKeepAliveInterval = 20 * time.Millisecond

func TestTheFullLogExplainsKeyRejectionAndPasswordSuccess(t *testing.T) {
	path, contents, _ := keyPair(t)
	_, _, accepted := keyPair(t)
	const password = "diagnostic-test-password"
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{accepted}, Password: password, ExitCode: 7,
	})
	dialer := dialerFor(t, server, sshclient.Auth{
		ReadFile: func(string) ([]byte, error) { return contents, nil },
		Password: func(sshclient.Target) (string, bool) { return password, true },
	})
	process := openWithLog(t, dialer, targetWith(server, path), connectionlog.Full)
	output, err := io.ReadAll(process)
	if err != nil {
		t.Fatal(err)
	}
	info := process.Wait()
	seen := string(output) + info.Notice
	expectLines(t, seen,
		"提示する鍵交換アルゴリズム：", "提示する暗号：", "提示するMAC：",
		"サーバーのSSHバージョン：SSH-2.0-Go",
		"採用された鍵交換：", "クライアント → サーバー：暗号", "サーバー → クライアント：暗号",
		"サーバーが受け付ける認証方式：", "成功しなかった認証方式：none, publickey",
		"認証方式passwordで認証されました。",
		"SSHセッションチャンネルが開きました", "PTY要求が受け入れられました", "起動要求が受け入れられました",
		"SSHセッションが終了しました：コード7",
	)
	if strings.Contains(seen, password) {
		t.Fatal("the diagnostic log exposed a password")
	}
	if info.Code != 7 {
		t.Fatal("logging changed the remote exit status")
	}
}

// シェルが終わったあとの接続ログは、出力に書かずに Notice で返す。engine がモードを
// 戻してから書くので、終わったプログラムの代替画面に隠れない。
func TestTheLogOfHowTheShellEndedComesWithTheNoticeInsteadOfTheOutput(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{ExitCode: 7})
	process := openWithLog(t, dialer, target, connectionlog.Detailed)
	output, err := io.ReadAll(process)
	if err != nil {
		t.Fatal(err)
	}
	info := process.Wait()
	const ended = "SSHセッションが終了しました：コード7"
	if strings.Contains(string(output), ended) {
		t.Fatalf("output = %q; the line was written where the program's alternate screen hides it", output)
	}
	if !strings.Contains(info.Notice, ended) {
		t.Fatalf("notice = %q, want %q", info.Notice, ended)
	}
}

// observedKeepAlives は、シェルが動いているあいだにサーバーへ届くのを待つ keepalive の数である。接続ログの行は
// 送る前に書くので、1 回でも届いていれば、画面へ書く作りなら書いている。応答が遅れた回のあとに、応答が戻る回も
// 含むように 3 回待つ。
const observedKeepAlives = 3

// openShellWaitingForKeepAlives は、keepalive が observedKeepAlives 回届くまで動き続けるシェルを開き、その出力を
// 終わりまで読む。
func openShellWaitingForKeepAlives(t *testing.T, options serverOptions, level connectionlog.Level) (output string, exit terminal.ExitInfo) {
	t.Helper()
	enough := make(chan struct{})
	options.OnShell = func(channel ssh.Channel) {
		select {
		case <-enough:
		case <-t.Context().Done():
		}
	}
	server, dialer, target := streamSetup(t, options)
	target.KeepAlive, target.KeepAliveMax = diagnosticKeepAliveInterval, 1000
	process := openWithLog(t, dialer, target, level)
	go func() {
		defer close(enough)
		testwait.Reached(func() bool { return server.KeepAlives() >= observedKeepAlives })
	}()
	contents, err := io.ReadAll(process)
	if err != nil {
		t.Fatal(err)
	}
	if server.KeepAlives() < observedKeepAlives {
		t.Fatalf("the server saw %d keepalives", server.KeepAlives())
	}
	return string(contents), process.Wait()
}

// answeringTheFirstKeepAliveLate は、最初の keepalive にだけ、応答なしと数えられるほど遅れて答えるサーバーの設定を返す。
func answeringTheFirstKeepAliveLate() serverOptions {
	var first sync.Once
	return serverOptions{
		OnGlobalRequest: func(_ ssh.Conn, request *ssh.Request) bool {
			answersLate := false
			first.Do(func() {
				answersLate = true
				time.AfterFunc(3*diagnosticKeepAliveInterval, func() { _ = request.Reply(false, nil) })
			})
			return answersLate
		},
	}
}

func TestTheFullLogShowsEachKeepAliveWhileTheShellRuns(t *testing.T) {
	output, _ := openShellWaitingForKeepAlives(t, serverOptions{}, connectionlog.Full)
	expectLines(t, output, "[sshc][debug3] keepaliveを送信します。", "[sshc][debug3] keepaliveの応答を受信しました")
}

// -vv までは、keepalive が全画面のプログラム（htop、vim）の表示や、プロンプトに入力中のコマンドに割り込まない。
// 応答が遅れた回があっても同じである。
func TestTheDetailedLogLeavesTheScreenOfARunningShellAlone(t *testing.T) {
	output, _ := openShellWaitingForKeepAlives(t, answeringTheFirstKeepAliveLate(), connectionlog.Detailed)
	_, afterConnecting, found := strings.Cut(output, "keepalive：")
	if !found {
		t.Fatalf("output = %q, want the keepalive interval among the lines about connecting", output)
	}
	if strings.Contains(afterConnecting, "keepalive") {
		t.Fatalf("output = %q; a keepalive was written on the screen of the running program", output)
	}
}

// 応答が戻った接続は、あとで別の理由で終わる。そのときに、関係のない前の抜けを理由のように出さない。
func TestAKeepAliveThatWasAnsweredLateIsNotGivenAsAReasonWhenTheShellEnds(t *testing.T) {
	output, exit := openShellWaitingForKeepAlives(t, answeringTheFirstKeepAliveLate(), connectionlog.Full)
	const unanswered = "keepaliveの応答がありません"
	if seen := output + exit.Notice; strings.Contains(seen, unanswered) {
		t.Fatalf("output and notice = %q; the late answer was reported although the connection recovered", seen)
	}
}

func TestTheKeepAliveLogExplainsWhyAnUnresponsiveConnectionWasClosed(t *testing.T) {
	_, dialer, target := streamSetup(t, serverOptions{
		IgnoreKeepAlives: true,
		OnShell:          func(channel ssh.Channel) { _, _ = io.Copy(io.Discard, channel) },
	})
	target.KeepAlive, target.KeepAliveMax = diagnosticKeepAliveInterval, 2
	process := openWithLog(t, dialer, target, connectionlog.Full)
	output, err := io.ReadAll(process)
	if err != nil {
		t.Fatal(err)
	}
	info := process.Wait()

	// 切断した理由は、出力に書かずに、輸送が落ちたことの文より前に置いて返す。
	// 出力に書くと、動いているプログラムの画面を崩し、終わったプログラムの代替画面に隠れる。
	const (
		unanswered   = "keepaliveの応答がありません"
		limitReached = "keepaliveの連続失敗が上限に達したため、SSH接続を切断します。"
	)
	if strings.Contains(string(output), unanswered) || strings.Contains(string(output), limitReached) {
		t.Fatalf("output = %q; the reason was written on the screen of the running program", output)
	}
	if !info.TransportLost {
		t.Fatalf("exit = %+v, want a lost transport", info)
	}
	rest := info.Notice
	for _, line := range []string{"連続1/2回", "連続2/2回", "context deadline exceeded", "[sshc][debug1] " + limitReached} {
		_, after, found := strings.Cut(rest, line)
		if !found {
			t.Fatalf("notice = %q, want %q after the lines before it", info.Notice, line)
		}
		rest = after
	}
}

// 遅い回線でファイルを送っているあいだや長い出力のあいだは、keepalive の応答だけが遅れ続ける。
func TestASessionThatKeepsReceivingStaysOpenWhileItsKeepAlivesGoUnanswered(t *testing.T) {
	_, dialer, target := streamSetup(t, writingWithoutAnsweringKeepAlives(t))
	// 書き込みの間隔より十分に長くし、どの回にもデータが届くようにする。
	target.KeepAlive, target.KeepAliveMax = 200*time.Millisecond, 2
	process := openWithLog(t, dialer, target, connectionlog.Full)

	// 応答の無い回が上限を超えても、次の回まで続く。切断していれば、読み取りが先に終わって落ちる。
	for range target.KeepAliveMax + 1 {
		readUntil(t, process, "ほかのデータを受信しているため、接続を続けます。")
	}
}

// This writer deliberately relies on Stream to serialize diagnostic and remote
// stderr writes. Reading it after Stream returns also verifies keepalive stopped.
type keepAliveLog struct {
	bytes.Buffer
	replied chan struct{}
	once    sync.Once
}

func (log *keepAliveLog) Write(contents []byte) (int, error) {
	written, err := log.Buffer.Write(contents)
	if bytes.Contains(contents, []byte("keepaliveの応答を受信しました")) {
		log.once.Do(func() { close(log.replied) })
	}
	return written, err
}

func TestStreamLogsKeepAliveRepliesAlongsideRemoteStderr(t *testing.T) {
	log := &keepAliveLog{replied: make(chan struct{})}
	_, dialer, target := streamSetup(t, serverOptions{
		OnShell: func(channel ssh.Channel) {
			_, _ = io.WriteString(channel.Stderr(), "remote diagnostic\n")
			select {
			case <-log.replied:
			case <-t.Context().Done():
			}
		},
	})
	target.KeepAlive = diagnosticKeepAliveInterval
	dialer.Verbosity = func() connectionlog.Level { return connectionlog.Full }
	// Bound failures of the fixture; a successful keepalive releases it directly.
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	code, err := dialer.Stream(ctx, target, "fixture", sshclient.Streams{Out: io.Discard, Err: log})
	if err != nil || code != 0 {
		t.Fatalf("Stream = %d, %v", code, err)
	}
	expectLines(t, log.String(), "remote diagnostic", "keepaliveの応答を受信しました", "SSHセッションが終了しました：コード0")
}
