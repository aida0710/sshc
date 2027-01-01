package sshclient_test

import (
	"context"
	"crypto/rand"
	"io"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/keys"
	"sshc/internal/knownhosts"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
)

// 接続ログの中身。どの深さで何を言い、何を言わないか。

// passphraseKeyPair は、パスフレーズ付きの鍵ひとつをメモリ上に作る。
func passphraseKeyPair(t *testing.T, passphrase string) (contents []byte, public ssh.PublicKey) {
	t.Helper()
	private, err := keys.GeneratePrivateKey(keys.AlgorithmEd25519, 0, rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := keys.EncodePrivateKey(private, "fixture", []byte(passphrase))
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	return encoded, signer.PublicKey()
}

func openWithLog(t *testing.T, dialer sshclient.Dialer, target sshclient.Target, level connectionlog.Level) terminal.Process {
	t.Helper()
	dialer.Verbosity = func() connectionlog.Level { return level }
	process, err := dialer.Open(context.Background(), target, terminal.Size{Cols: 120, Rows: 40})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = process.Close() })
	return process
}

func expectLines(t *testing.T, seen string, wanted ...string) {
	t.Helper()
	for _, want := range wanted {
		if !strings.Contains(seen, want) {
			t.Errorf("the connection log did not contain %q:\n%s", want, seen)
		}
	}
}

// 接続の後の案内（送らなかった起動スニペットなど）は、接続ログを出さない設定でも
// [sshc] の行としてターミナルへ出る。
func TestAnAnnouncementAfterReadyIsShownEvenWhenTheConnectionLogIsQuiet(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell: func(channel ssh.Channel) {
			_, _ = io.Copy(io.Discard, channel)
		},
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	process := openWithLog(t, dialerFor(t, server, auth), targetWith(server, path), connectionlog.Notice)
	readier := process.(terminal.Readier)
	<-readier.Ready()
	if err := readier.ReadyErr(); err != nil {
		t.Fatalf("Ready = %v", err)
	}

	// ターミナルへの出力は読み手が読むまで進まないので、書くのは別の goroutine で行う。
	go process.(terminal.Announcer).Announce("起動スニペットを送りませんでした。")

	readUntil(t, process, "[sshc] 起動スニペットを送りませんでした。\r\n")
}

// 鍵が複数あるとき、読めない鍵は他の鍵で通れば誰にも報告されない。深さ 2 は
// 鍵ごとにフィンガープリントと復号の仕方を言い、使えなかった鍵も言う。パスフレーズは言わない。
func TestTheDetailedLogNamesEachKeyByFingerprintAndHowItWasUnlocked(t *testing.T) {
	contents, public := passphraseKeyPair(t, "correct horse")
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell:    func(channel ssh.Channel) { _, _ = io.WriteString(channel, "ready\r\n") },
	})
	dialer := dialerFor(t, server, sshclient.Auth{
		ReadFile: func(path string) ([]byte, error) {
			if path == "/keys/missing" {
				return nil, io.ErrUnexpectedEOF
			}
			return contents, nil
		},
		Stored: func(string) (string, bool) { return "correct horse", true },
	})
	process := openWithLog(t, dialer, targetWith(server, "/keys/id_ed25519", "/keys/missing"), connectionlog.Detailed)

	seen := readUntil(t, process, "ready")
	expectLines(t, seen,
		"認証方式の候補（試す順）：publickey, keyboard-interactive, password",
		"鍵/keys/id_ed25519："+public.Type()+" "+ssh.FingerprintSHA256(public)+"（保存済みパスフレーズで復号）",
		"鍵/keys/missingは使用できません：unexpected EOF",
		"公開鍵認証で試す鍵：1件",
		"認証方式publickeyで認証されました。",
	)
	if strings.Contains(seen, "correct horse") {
		t.Fatalf("the connection log exposed the passphrase:\n%s", seen)
	}
}

// 「一致しない鍵」と断られたユーザーが見たいのは、どの行のどの鍵と比べたかである。
func TestTheDetailedLogPointsAtTheKnownHostsLineItComparedWith(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell:    func(channel ssh.Channel) { _, _ = io.WriteString(channel, "ready\r\n") },
	})
	auth := sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }}
	hostField := "[" + server.Host() + "]:" + server.Port()

	t.Run("matched", func(t *testing.T) {
		known := "# written by hand\n" + knownHostsLine(hostField, server.HostKey.PublicKey())
		dialer := sshclient.Dialer{Auth: auth, HostKeys: sshclient.HostKeys{
			Read: func(string) ([]byte, error) { return []byte(known), nil },
		}}
		process := openWithLog(t, dialer, targetWith(server, path), connectionlog.Detailed)
		expectLines(t, readUntil(t, process, "ready"),
			"サーバーのホスト鍵："+server.HostKey.PublicKey().Type()+" "+ssh.FingerprintSHA256(server.HostKey.PublicKey()),
			"ホスト鍵はknown_hostsの2行目と一致しました。",
		)
	})

	t.Run("changed", func(t *testing.T) {
		_, _, another := keyPair(t)
		known := "# written by hand\n" + knownHostsLine(hostField, another)
		dialer := sshclient.Dialer{Auth: auth, HostKeys: sshclient.HostKeys{
			Read: func(string) ([]byte, error) { return []byte(known), nil },
		}}
		process := openWithLog(t, dialer, targetWith(server, path), connectionlog.Detailed)
		expectLines(t, readUntil(t, process, "ホスト鍵を受け入れませんでした"),
			"known_hostsの2行目には別の鍵があります："+another.Type()+" "+ssh.FingerprintSHA256(another),
			"ホスト鍵を受け入れませんでした：the host key does not match the one in known_hosts",
		)
	})
}

// サーバーの banner は、ユーザーへ向けた案内なので、OpenSSH と同じく、接続ログを出さない設定でも出す。
// サーバーが書いた文なので制御文字は落とす。
func TestTheBannerIsShownEvenWhenTheConnectionLogIsQuietWithoutControlCharacters(t *testing.T) {
	dialer, target := serverWithABanner(t)
	seen := readUntil(t, openWithLog(t, dialer, target, connectionlog.Notice), "ready")
	expectLines(t, seen, "[sshc] サーバーのバナー：", "[sshc]   Welcome to the fixture", "[sshc]   Authorised users only")
	if strings.Contains(seen, "\x07") {
		t.Fatalf("the banner carried a control character to the terminal:\n%q", seen)
	}
}

// LogLevel ERROR などと書いて banner を隠している接続先では、OpenSSH と同じく出さない。接続ログを出す設定なら出す。
func TestALogLevelBelowInfoHidesTheBannerUntilTheConnectionLogIsAskedFor(t *testing.T) {
	dialer, target := serverWithABanner(t)
	target.LogLevelBelowInfo = true

	if seen := readUntil(t, openWithLog(t, dialer, target, connectionlog.Notice), "ready"); strings.Contains(seen, "Welcome") {
		t.Fatalf("the banner was shown although LogLevel hides it:\n%s", seen)
	}
	seen := readUntil(t, openWithLog(t, dialer, target, connectionlog.Brief), "ready")
	expectLines(t, seen, "[sshc][debug1] サーバーのバナー：", "[sshc][debug1]   Welcome to the fixture")
}

// PAM は、アカウントのロックなど、断った理由を問いの無い形で送る。出さないと、保存したパスワードが違うように見える。
func TestAMessageTheServerSendsWithoutAQuestionIsShownBeforeTheNextQuestion(t *testing.T) {
	server := newTestServer(t, serverOptions{
		Keyboard:               map[string]string{"Password: ": "hunter2"},
		KeyboardRefusalMessage: "The account is locked\x07 due to 3 failed logins.\n(10 minutes left to unlock)\n",
	})
	auth := sshclient.Auth{Password: func(sshclient.Target) (string, bool) { return "hunter3", true }}
	target := targetWith(server)
	// OpenSSH 10.3 以降の ssh は、LogLevel ERROR などの接続先でもこのメッセージを出す。
	target.LogLevelBelowInfo = true
	process := openWithLog(t, dialerFor(t, server, auth), target, connectionlog.Notice)

	seen := readUntil(t, process, "Saved password was rejected.")
	expectLines(t, seen, "[sshc] サーバーからのメッセージ：\r\n"+
		"[sshc]   The account is locked due to 3 failed logins.\r\n"+
		"[sshc]   (10 minutes left to unlock)\r\n")
}

// serverWithABanner は、認証の前に案内を送り、シェルが始まると ready と書くサーバーと、そこへの接続を作る。
func serverWithABanner(t *testing.T) (sshclient.Dialer, sshclient.Target) {
	t.Helper()
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		Banner:     "Welcome\x07 to the fixture\nAuthorised users only\n",
		OnShell:    func(channel ssh.Channel) { _, _ = io.WriteString(channel, "ready\r\n") },
	})
	dialer := dialerFor(t, server, sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }})
	return dialer, targetWith(server, path)
}

// 尋ねずに信頼して保存した鍵は、あとで見直せるように、OpenSSH と同じく、接続ログを出さない設定でも知らせる。
func TestAHostKeySavedWithoutAskingIsAnnouncedEvenWhenTheConnectionLogIsQuiet(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell:    func(channel ssh.Channel) { _, _ = io.WriteString(channel, "ready\r\n") },
	})
	dialer := sshclient.Dialer{
		Auth: sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }},
		HostKeys: sshclient.HostKeys{
			Read: func(string) ([]byte, error) { return nil, nil },
			Add:  func(string, knownhosts.Candidate) error { return nil },
		},
	}
	target := targetWith(server, path)
	target.Strict = "accept-new"
	hostKey := server.HostKey.PublicKey().Type() + " " + ssh.FingerprintSHA256(server.HostKey.PublicKey())

	seen := readUntil(t, openWithLog(t, dialer, target, connectionlog.Notice), "ready")
	expectLines(t, seen, "[sshc] bastionはknown_hostsに無い接続先なので、ホスト鍵を"+testKnownHosts.User[0]+"に保存しました（StrictHostKeyChecking accept-new）："+hostKey)

	target.LogLevelBelowInfo = true
	if seen := readUntil(t, openWithLog(t, dialer, target, connectionlog.Notice), "ready"); strings.Contains(seen, "保存しました") {
		t.Fatalf("the saved host key was announced although LogLevel hides it:\n%s", seen)
	}
}

// 鍵が何本もあるとき、どれで通ったかは、試した鍵の一覧だけでは分からない。
func TestTheDetailedLogSaysWhichKeyTheServerAccepted(t *testing.T) {
	home := t.TempDir()
	refusedPath, _ := writeKey(t, home, "id_refused", nil)
	acceptedPath, accepted := writeKey(t, home, "id_accepted", nil)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{accepted.PublicKey()},
		OnShell:    func(channel ssh.Channel) { _, _ = io.WriteString(channel, "ready\r\n") },
	})
	dialer := dialerFor(t, server, sshclient.Auth{})

	seen := readUntil(t, openWithLog(t, dialer, targetWith(server, refusedPath, acceptedPath), connectionlog.Detailed), "ready")
	expectLines(t, seen, "サーバーが鍵"+acceptedPath+"を受け付けました："+ssh.FingerprintSHA256(accepted.PublicKey()))
	if strings.Contains(seen, "サーバーが鍵"+refusedPath+"を受け付けました") {
		t.Fatalf("the log named a key that the server refused:\n%s", seen)
	}
}

func TestTheDetailedLogNamesTheServerVersionOnce(t *testing.T) {
	dialer, target := serverWithABanner(t)
	seen := readUntil(t, openWithLog(t, dialer, target, connectionlog.Detailed), "ready")
	if count := strings.Count(seen, "[sshc][debug2] サーバーのSSHバージョン：SSH-2.0-Go"); count != 1 {
		t.Fatalf("the server version was written %d times, want once:\n%s", count, seen)
	}
}

// セッションを開くときに何を頼んだかは、深さ 2 で分かる。効かない設定も
// ここで言う。`sshc info` を開かずに、接続したターミナルでそのまま読めるためである。
func TestTheDetailedLogListsWhatTheSessionAskedFor(t *testing.T) {
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell:    func(channel ssh.Channel) { _, _ = io.WriteString(channel, "ready\r\n") },
	})
	dialer := dialerFor(t, server, sshclient.Auth{ReadFile: func(string) ([]byte, error) { return contents, nil }})
	target := targetWith(server, path)
	target.SetEnv = []sshclient.EnvVar{{Name: "LANG", Value: "ja_JP.UTF-8"}}
	target.KeepAlive = 15 * time.Second
	target.KeepAliveMax = 2
	target.Notices = []sshclient.Notice{{Keyword: "RemoteForward", Detail: "sshc does not ask the remote to listen"}}

	process := openWithLog(t, dialer, target, connectionlog.Detailed)
	seen := readUntil(t, process, "keepalive")
	expectLines(t, seen,
		"設定RemoteForwardは適用しません：sshc does not ask the remote to listen",
		"環境変数LANGを送りました。",
		"PTYを要求します：120列 × 40行（TERM=xterm-256color）。",
		"シェルを起動します。",
		"keepalive：15sごとに送り、2回続けて応答が無ければ切断します。",
	)
	if strings.Contains(seen, "ja_JP.UTF-8") {
		t.Fatalf("the connection log wrote an environment value:\n%s", seen)
	}
}

// 深さ 3 は agent の鍵をフィンガープリントで一覧する。どの鍵が agent から来たかは、
// 他に確かめる場所が無い。
func TestTheFullLogListsAgentKeysByFingerprint(t *testing.T) {
	socket, agentKey := runTestAgent(t, t.TempDir())
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{agentKey.PublicKey()},
		OnShell:    func(channel ssh.Channel) { _, _ = io.WriteString(channel, "ready\r\n") },
	})
	dialer := dialerFor(t, server, sshclient.Auth{Agent: unixSocketAgent(socket)})

	process := openWithLog(t, dialer, targetWith(server), connectionlog.Full)
	expectLines(t, readUntil(t, process, "ready"),
		"ssh-agentの鍵：1件（"+socket+"）",
		"ssh-agentの鍵："+agentKey.PublicKey().Type()+" "+ssh.FingerprintSHA256(agentKey.PublicKey()),
		"サーバーがssh-agentの鍵を受け付けました："+ssh.FingerprintSHA256(agentKey.PublicKey()),
		"提示するホスト鍵アルゴリズム：ssh-ed25519",
		"サーバーのSSHバージョン：SSH-2.0-Go",
	)
}

// パスワードは出どころだけを言う。保存済みなら送ったことを、無ければ尋ねる
// ことを言い、値そのものは書かない。
func TestTheDetailedLogSaysWhereThePasswordCameFrom(t *testing.T) {
	server := newTestServer(t, serverOptions{
		Password: "hunter2",
		OnShell:  func(channel ssh.Channel) { _, _ = io.WriteString(channel, "ready\r\n") },
	})
	dialer := dialerFor(t, server, sshclient.Auth{
		Password: func(sshclient.Target) (string, bool) { return "hunter2", true },
	})

	process := openWithLog(t, dialer, targetWith(server), connectionlog.Detailed)
	seen := readUntil(t, process, "ready")
	expectLines(t, seen,
		"publickeyは試しません：IdentityFileが無く、ssh-agentも使いません。",
		"認証方式を試します：password",
		"保存済みパスワードを送ります。",
		"認証方式passwordで認証されました。",
	)
	if strings.Contains(seen, "hunter2") {
		t.Fatalf("the connection log exposed the password:\n%s", seen)
	}
}

// 非対話の接続はユーザーに尋ねずに終わるので、入力を求めるとは書かない。
func TestTheNonInteractiveLogSaysTheStoredTOTPWasRejectedWithoutPromisingToAsk(t *testing.T) {
	server := newTestServer(t, serverOptions{Keyboard: map[string]string{"Verification code: ": "654321"}})
	dialer := dialerFor(t, server, sshclient.Auth{
		TOTP: func(sshclient.Target, string) (string, bool) { return "123456", true },
	})
	dialer.Verbosity = func() connectionlog.Level { return connectionlog.Detailed }
	var log strings.Builder

	_, err := dialer.Stream(context.Background(), targetWith(server), "true",
		sshclient.Streams{Out: io.Discard, Err: &log})
	if err == nil {
		t.Fatal("Stream succeeded with a rejected TOTP")
	}
	seen := log.String()
	expectLines(t, seen, "保存済みTOTPが拒否されました。")
	if strings.Contains(seen, "入力を求めます") {
		t.Fatalf("the non-interactive log promised to ask the user:\n%s", seen)
	}
}
