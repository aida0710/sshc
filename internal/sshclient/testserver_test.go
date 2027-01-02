package sshclient_test

import (
	"cmp"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	pkgsftp "github.com/pkg/sftp"
	"golang.org/x/crypto/ssh"
)

// testServer は、このプロセスの中で回る本物の SSH サーバーである。
//
// 偽物に置き換えない。このパッケージの検査対象はプロトコルそのものなので、
// ハンドシェイクを模したものと突き合わせても何も確かめられない。
//
// 待ち受けるのは 127.0.0.1 の任意ポートである。net.Pipe では動かない。
// あれは同期的で、書き込みが対応する読み取りまで返らない。SSH のバージョン文字列の
// 交換は両側が先に書くので、その場で相互に固まる。x/crypto/ssh 自身の検査が
// ループバックのソケットを使っているのは同じ理由である。リモートにも外部
// バイナリにも触れないという約束は、これで守られている。
type testServer struct {
	t          *testing.T
	config     *ssh.ServerConfig
	HostKey    ssh.Signer
	ExitCode   int
	Banner     string
	OnShell    func(channel ssh.Channel)
	acceptKeys []ssh.PublicKey
	password   string
	keyboard   map[string]string
	options    serverOptions
	listener   net.Listener

	mutex    sync.Mutex
	ptyTerm  string
	ptySize  [2]uint32
	ptyModes ssh.TerminalModes
	sizes    [][2]uint32
	// ptyEffective は、OpenSSH の sshd と同じ規則で決まる PTY の寸法である。
	// PTY が無い間の window-change は、後から来る pty-req の寸法で上書きされる。
	ptyEffective [2]uint32
	ptyRequested bool
	env          []string
	command      string
	commands     []string
	shellRan     bool
	usedKey      ssh.PublicKey
	dialed       []string
	connected    int
	// attempts は、認証がこのサーバーへ届いた回数である。鍵を集めるだけの
	// 操作が認証情報を差し出していないことを、これで言う。
	attempts int
	// keyboardAnswers は、keyboard-interactive の質問へクライアントが返した答えの
	// 並びである。質問に答えずに打ち切った回は入らない。
	keyboardAnswers [][]string
	// keepAlives は、接続そのものへ届いた keepalive の回数である。
	keepAlives int
	// disconnected は、届いた要求を読み終えて終わった接続の数である。
	disconnected int
	// sftpOpened は、開いた SFTP の subsystem の数である。
	sftpOpened int
}

// keyboardExchange は、keyboard-interactive の問いひとつと、その正解である。
type keyboardExchange struct{ question, answer string }

type serverOptions struct {
	// AcceptKeys は公開鍵認証で通す鍵。空なら公開鍵認証を拒む。
	AcceptKeys []ssh.PublicKey
	// RequiredKeyCount は、AcceptKeys のうち、別々の鍵で署名させる本数である。2 なら、sshd の AuthenticationMethods
	// publickey,publickey の形になる。0 と 1 は、1本で通す。
	RequiredKeyCount int
	// OnOfferedKey は、公開鍵の問い合わせか署名が届くたびに、判断の前に呼ばれる。
	OnOfferedKey func(offered ssh.PublicKey)
	// SignatureAlgorithms は、公開鍵認証で受け付ける署名のアルゴリズムである。空なら x/crypto/ssh の既定。
	SignatureAlgorithms []string
	// MaxAuthTries は、この回数の認証失敗で接続を切る sshd の MaxAuthTries である。
	// 0 なら x/crypto/ssh の既定。
	//
	// sshd と違い、x/crypto/ssh のサーバーは、断った公開鍵の問い合わせを、この回数までは失敗に数えない。断る鍵だけを
	// 差し出すと、この回数の2倍の鍵を断ったときに切る。
	MaxAuthTries int
	// Password は password 認証で通す文字列。空なら拒む。
	Password string
	// Keyboard は keyboard-interactive の質問と正解。
	Keyboard map[string]string
	// KeyboardDialogue は、1回の keyboard-interactive の中で、1問ずつ順に尋ねる画面に出さない問いである。期限切れの
	// パスワードを変えさせる PAM の形である。
	KeyboardDialogue []keyboardExchange
	// KeyboardRefusesWithoutAsking は、keyboard-interactive を問いを出さずに断る。PAM の無い
	// OpenSSH の形である。
	KeyboardRefusesWithoutAsking bool
	// AsksForNewPassword は、keyboard-interactive の1問のあとに password を求め、打たれたパスワードを期限切れとして
	// 新しいパスワードを求めるサーバー（SSH_MSG_USERAUTH_PASSWD_CHANGEREQ）を再現する。
	AsksForNewPassword bool
	// KeyboardEcho はkeyboard-interactiveで入力を表示する指定を再現する。
	// OTPを表示入力として返す実在サーバーがあるため、非表示だけでは不十分。
	KeyboardEcho        bool
	KeyboardName        string
	KeyboardInstruction string
	// KeyboardRefusalMessage は、Keyboard への応答が違うときに、断る前に問いを付けずに送る文である。PAM が断った理由を
	// 伝える形である。空なら送らない。
	KeyboardRefusalMessage string
	// ExitCode はシェルの終了コード。
	ExitCode int
	// IgnoreKeepAlives は、keepalive に返事をしない相手を再現する。NAT が状態を
	// 捨てた接続では書き込みは成功し、応答だけが永久に来ない。
	IgnoreKeepAlives bool
	// OmitExitStatus は、exit-status も exit-signal も送らずにチャンネルだけを
	// 閉じるサーバーを再現する。輸送（TCP と SSH の接続）は生きたままである。
	OmitExitStatus bool
	// BeforeEnvReply は、env 要求に答える前に呼ばれる。SetEnv の往復が
	// 遅い相手を再現する。
	BeforeEnvReply func()
	// BeforePasswordReply は、password 認証に答える前に呼ばれる。失敗時に
	// 遅延を入れる PAM や、プッシュ承認を待つサーバーを再現する。
	BeforePasswordReply func()
	// AllowDirectTCPIP は direct-tcpip チャンネルを通すか。ProxyJump の手前側で要る。
	AllowDirectTCPIP bool
	// ProhibitDirectTCPIP は、direct-tcpip を OpenSSH の AllowTcpForwarding no と同じ理由（administratively
	// prohibited）で断る。
	ProhibitDirectTCPIP bool
	// DirectTCPIPFailure は、direct-tcpip の行き先へつなげなかったと答えるときの文である。OpenSSH は、strerror か
	// gai_strerror の文を返す。空なら no route にする。
	DirectTCPIPFailure string
	// Reached は、direct-tcpip の行き先ごとに返す接続である。
	Reached map[string]func() net.Conn
	// OnShell は、シェルが開いたあとにサーバー側が行うことである。
	OnShell func(channel ssh.Channel)
	// OnExec handles exec requests separately when a test needs to distinguish shell traffic.
	OnExec func(channel ssh.Channel)
	// AnswerExec は、コマンドごとの標準出力と終了コードを返す。answered が false なら、
	// ふつうの exec として扱う。
	AnswerExec func(command string) (stdout string, status uint32, answered bool)
	// OnAgentChannel は、借りた agent へリモート側から話しかける。
	OnAgentChannel func(conn net.Conn)
	// ReopenAgentChannel は、受け取るたびに、借りた agent のチャンネルをもう1本開かせる。nil なら1本だけ開く。
	ReopenAgentChannel <-chan struct{}
	// OnGlobalRequest may handle forwarding requests for an end-to-end fixture.
	OnGlobalRequest func(ssh.Conn, *ssh.Request) bool
	// Banner は、認証の前にサーバーが送る文言である。
	Banner string
	// ServeSFTP は、SFTP の subsystem を、このマシンのファイルで答える。
	ServeSFTP bool
	// ECDSAHostKey は、ed25519 に加えて ECDSA のホスト鍵も持たせる。普通の
	// Ubuntu が三種類持っているのと同じ状況であり、どれを名乗るかを決めるのは
	// クライアントの優先順である。
	ECDSAHostKey bool
	// Algorithms は、サーバーが受け付ける鍵交換・暗号・MAC である。空の並びは x/crypto/ssh の既定にする。
	Algorithms ssh.Algorithms
}

func newTestServer(t *testing.T, options serverOptions) *testServer {
	t.Helper()
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })

	server := &testServer{
		t: t, HostKey: signer, ExitCode: options.ExitCode,
		acceptKeys: options.AcceptKeys, password: options.Password,
		keyboard: options.Keyboard, OnShell: options.OnShell,
		listener: listener,
	}
	config := &ssh.ServerConfig{
		Config: ssh.Config{
			KeyExchanges: options.Algorithms.KeyExchanges, Ciphers: options.Algorithms.Ciphers, MACs: options.Algorithms.MACs,
		},
		MaxAuthTries: options.MaxAuthTries, PublicKeyAuthAlgorithms: options.SignatureAlgorithms,
	}
	config.AddHostKey(signer)
	if options.ECDSAHostKey {
		config.AddHostKey(newECDSAHostKey(t))
	}
	if len(options.AcceptKeys) > 0 {
		config.PublicKeyCallback = func(_ ssh.ConnMetadata, offered ssh.PublicKey) (*ssh.Permissions, error) {
			server.noteAttempt()
			if options.OnOfferedKey != nil {
				options.OnOfferedKey(offered)
			}
			for _, accepted := range server.acceptKeys {
				if string(accepted.Marshal()) == string(offered.Marshal()) {
					server.mutex.Lock()
					server.usedKey = offered
					server.mutex.Unlock()
					return &ssh.Permissions{}, nil
				}
			}
			return nil, errors.New("unknown public key")
		}
		if options.RequiredKeyCount > 1 {
			config.PublicKeyCallback = requireMoreKeys(options.RequiredKeyCount-1, nil, config.PublicKeyCallback)
		}
	}
	if options.Password != "" {
		config.PasswordCallback = func(_ ssh.ConnMetadata, offered []byte) (*ssh.Permissions, error) {
			server.noteAttempt()
			if options.BeforePasswordReply != nil {
				options.BeforePasswordReply()
			}
			if string(offered) == server.password {
				return &ssh.Permissions{}, nil
			}
			return nil, errors.New("wrong password")
		}
	}
	if len(options.Keyboard) > 0 {
		config.KeyboardInteractiveCallback = func(
			_ ssh.ConnMetadata, challenge ssh.KeyboardInteractiveChallenge,
		) (*ssh.Permissions, error) {
			server.noteAttempt()
			questions := make([]string, 0, len(server.keyboard))
			for question := range server.keyboard {
				questions = append(questions, question)
			}
			echos := make([]bool, len(questions))
			for index := range echos {
				echos[index] = options.KeyboardEcho
			}
			answers, err := challenge(options.KeyboardName, options.KeyboardInstruction, questions, echos)
			if err != nil {
				return nil, err
			}
			server.noteKeyboardAnswers(answers)
			for index, question := range questions {
				if index >= len(answers) || answers[index] != server.keyboard[question] {
					return nil, refuseKeyboardAnswer(challenge, options.KeyboardRefusalMessage)
				}
			}
			return &ssh.Permissions{}, nil
		}
	}
	if len(options.KeyboardDialogue) > 0 {
		config.KeyboardInteractiveCallback = func(
			_ ssh.ConnMetadata, challenge ssh.KeyboardInteractiveChallenge,
		) (*ssh.Permissions, error) {
			server.noteAttempt()
			for _, exchange := range options.KeyboardDialogue {
				answers, err := challenge("", "", []string{exchange.question}, []bool{false})
				if err != nil {
					return nil, err
				}
				server.noteKeyboardAnswers(answers)
				if len(answers) != 1 || answers[0] != exchange.answer {
					return nil, errors.New("wrong answer")
				}
			}
			return &ssh.Permissions{}, nil
		}
	}
	if options.KeyboardRefusesWithoutAsking {
		config.KeyboardInteractiveCallback = func(ssh.ConnMetadata, ssh.KeyboardInteractiveChallenge) (*ssh.Permissions, error) {
			server.noteAttempt()
			return nil, errors.New("no such user")
		}
	}
	if options.AsksForNewPassword {
		config.KeyboardInteractiveCallback = askForNewPassword
	}
	if options.Banner != "" {
		config.BannerCallback = func(ssh.ConnMetadata) string { return options.Banner }
	}
	server.config = config
	server.options = options
	go server.accept()
	return server
}

// refuseKeyboardAnswer は、message があれば問いを付けずに送ってから、認証を断るエラーを返す。
func refuseKeyboardAnswer(challenge ssh.KeyboardInteractiveChallenge, message string) error {
	if message != "" {
		if _, err := challenge("", message, nil, nil); err != nil {
			return err
		}
	}
	return errors.New("wrong answer")
}

// askForNewPassword は、1問に答えたあとの password 認証で、新しいパスワードを求める。
//
// x/crypto/ssh のサーバーは SSH_MSG_USERAUTH_PASSWD_CHANGEREQ を送れない。番号が同じ 60 の keyboard-interactive の問いを、
// password の答えとして送って代わりにする。x/crypto/ssh のクライアントは、どちらも番号だけを見て断る。
func askForNewPassword(_ ssh.ConnMetadata, challenge ssh.KeyboardInteractiveChallenge) (*ssh.Permissions, error) {
	if _, err := challenge("", "", []string{"Badge number: "}, []bool{true}); err != nil {
		return nil, err
	}
	return nil, &ssh.PartialSuccessError{Next: ssh.ServerAuthCallbacks{
		PasswordCallback: func(ssh.ConnMetadata, []byte) (*ssh.Permissions, error) {
			_, err := challenge("", "Your password has expired.", nil, nil)
			return nil, err
		},
	}}
}

type publicKeyCallback = func(ssh.ConnMetadata, ssh.PublicKey) (*ssh.Permissions, error)

// requireMoreKeys は、accept が通す鍵で署名しても、あと more 本の別の鍵を求める公開鍵認証である。used は、もう署名した
// 鍵で、sshd と同じく2度は通さない。
func requireMoreKeys(more int, used []ssh.PublicKey, accept publicKeyCallback) publicKeyCallback {
	return func(connection ssh.ConnMetadata, offered ssh.PublicKey) (*ssh.Permissions, error) {
		isOffered := func(key ssh.PublicKey) bool { return string(key.Marshal()) == string(offered.Marshal()) }
		if slices.ContainsFunc(used, isOffered) {
			return nil, errors.New("this key was already used")
		}
		permissions, err := accept(connection, offered)
		if err != nil || more == 0 {
			return permissions, err
		}
		next := requireMoreKeys(more-1, append(slices.Clone(used), offered), accept)
		return nil, &ssh.PartialSuccessError{Next: ssh.ServerAuthCallbacks{PublicKeyCallback: next}}
	}
}

// allow は、direct-tcpip でこの宛先へ通してよいと登録する。
//
// 本物の TCP で接続するので、転送されたバイト列が端から端まで届くことを見られる。
func (s *testServer) allow(address string) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.options.Reached == nil {
		s.options.Reached = map[string]func() net.Conn{}
	}
	s.options.Reached[address] = func() net.Conn {
		conn, err := net.Dial("tcp", address)
		if err != nil {
			return nil
		}
		return conn
	}
}

// Address は、このサーバーが待ち受けている 127.0.0.1 の宛先である。
func (s *testServer) Address() string { return s.listener.Addr().String() }

// Host と Port は、Target を組み立てるためのものである。
func (s *testServer) Host() string {
	host, _, _ := net.SplitHostPort(s.Address())
	return host
}

func (s *testServer) Port() string {
	_, port, _ := net.SplitHostPort(s.Address())
	return port
}

func (s *testServer) accept() {
	for {
		conn, err := s.listener.Accept()
		if err != nil {
			return
		}
		go s.serve(conn)
	}
}

// Dial は、このサーバーへの接続をひとつ開く。
func (s *testServer) Dial() net.Conn {
	s.t.Helper()
	conn, err := net.Dial("tcp", s.Address())
	if err != nil {
		s.t.Fatal(err)
	}
	s.t.Cleanup(func() { _ = conn.Close() })
	return conn
}

func (s *testServer) serve(conn net.Conn) {
	defer func() { _ = conn.Close() }()
	connection, channels, requests, err := ssh.NewServerConn(conn, s.config)
	if err != nil {
		return
	}
	s.mutex.Lock()
	s.connected++
	s.mutex.Unlock()
	defer func() { _ = connection.Close() }()
	go func() {
		defer func() {
			s.mutex.Lock()
			s.disconnected++
			s.mutex.Unlock()
		}()
		for request := range requests {
			if s.options.OnGlobalRequest != nil && s.options.OnGlobalRequest(connection, request) {
				continue
			}
			if request.Type == "keepalive@openssh.com" {
				s.mutex.Lock()
				s.keepAlives++
				s.mutex.Unlock()
				if s.options.IgnoreKeepAlives {
					continue
				}
			}
			if request.WantReply {
				_ = request.Reply(false, nil)
			}
		}
	}()

	for newChannel := range channels {
		switch newChannel.ChannelType() {
		case "session":
			channel, channelRequests, err := newChannel.Accept()
			if err != nil {
				return
			}
			go s.session(connection, channel, channelRequests)
		case "direct-tcpip":
			s.forward(newChannel)
		default:
			_ = newChannel.Reject(ssh.UnknownChannelType, "unsupported")
		}
	}
}

// forward は direct-tcpip を、Reached に登録された接続へつなぐ。
//
// これが ProxyJump の手前側である。奥のサーバーへの net.Conn を、この
// チャンネルの上に載せる。
func (s *testServer) forward(newChannel ssh.NewChannel) {
	var payload struct {
		Host string
		Port uint32
		Orig string
		Ourm uint32
	}
	if err := ssh.Unmarshal(newChannel.ExtraData(), &payload); err != nil {
		_ = newChannel.Reject(ssh.ConnectionFailed, "bad payload")
		return
	}
	address := net.JoinHostPort(payload.Host, strconv.FormatUint(uint64(payload.Port), 10))
	s.mutex.Lock()
	s.dialed = append(s.dialed, address)
	open := s.options.Reached[address]
	s.mutex.Unlock()
	if s.options.ProhibitDirectTCPIP {
		_ = newChannel.Reject(ssh.Prohibited, "administratively prohibited")
		return
	}
	if !s.options.AllowDirectTCPIP || open == nil {
		_ = newChannel.Reject(ssh.ConnectionFailed, cmp.Or(s.options.DirectTCPIPFailure, "no route"))
		return
	}
	channel, requests, err := newChannel.Accept()
	if err != nil {
		return
	}
	go ssh.DiscardRequests(requests)
	remote := open()
	if remote == nil {
		_ = channel.Close()
		return
	}
	// sshd と同じく、片方向の EOF は相手側の送信だけを閉じ（half-close）、
	// 両方向が終わってから接続を閉じる。
	go func() {
		done := make(chan struct{}, 2)
		go func() {
			_, _ = io.Copy(remote, channel)
			if half, ok := remote.(interface{ CloseWrite() error }); ok {
				_ = half.CloseWrite()
			}
			done <- struct{}{}
		}()
		go func() {
			_, _ = io.Copy(channel, remote)
			_ = channel.CloseWrite()
			done <- struct{}{}
		}()
		<-done
		<-done
		_ = remote.Close()
		_ = channel.Close()
	}()
}

// channelConn は、SSH のチャンネルを net.Conn として見せる。agent の
// クライアントがそれを求めるからである。
type channelConn struct{ ssh.Channel }

func (channelConn) LocalAddr() net.Addr              { return dummyAddr{} }
func (channelConn) RemoteAddr() net.Addr             { return dummyAddr{} }
func (channelConn) SetDeadline(time.Time) error      { return nil }
func (channelConn) SetReadDeadline(time.Time) error  { return nil }
func (channelConn) SetWriteDeadline(time.Time) error { return nil }

type dummyAddr struct{}

func (dummyAddr) Network() string { return "ssh" }
func (dummyAddr) String() string  { return "channel" }

func (s *testServer) session(connection ssh.Conn, channel ssh.Channel, requests <-chan *ssh.Request) {
	for request := range requests {
		switch request.Type {
		case "pty-req":
			term, width, height, modes := parsePTY(request.Payload)
			s.mutex.Lock()
			s.ptyTerm, s.ptySize = term, [2]uint32{width, height}
			s.ptyModes = modes
			s.ptyEffective, s.ptyRequested = [2]uint32{width, height}, true
			s.mutex.Unlock()
			s.reply(request, true)
		case "window-change":
			width, height := parseWindowChange(request.Payload)
			s.mutex.Lock()
			s.sizes = append(s.sizes, [2]uint32{width, height})
			if s.ptyRequested {
				s.ptyEffective = [2]uint32{width, height}
			}
			s.mutex.Unlock()
		case "env":
			name, value := parseEnv(request.Payload)
			s.mutex.Lock()
			s.env = append(s.env, name+"="+value)
			s.mutex.Unlock()
			if s.options.BeforeEnvReply != nil {
				s.options.BeforeEnvReply()
			}
			s.reply(request, true)
		case "auth-agent-req@openssh.com":
			s.reply(request, true)
			// agent のチャンネルはサーバーが開く。借りた側から
			// 話しかけるものなので、向きはこちらからである。
			if s.options.OnAgentChannel != nil {
				go s.openAgentChannels(connection)
			}
		case "shell":
			s.mutex.Lock()
			s.shellRan = true
			s.mutex.Unlock()
			s.reply(request, true)
			go s.run(channel, false)
		case "exec":
			command := string(request.Payload[4:])
			s.mutex.Lock()
			s.command = command
			s.commands = append(s.commands, command)
			s.mutex.Unlock()
			s.reply(request, true)
			if s.options.AnswerExec != nil {
				if stdout, status, answered := s.options.AnswerExec(command); answered {
					go answerExec(channel, stdout, status)
					continue
				}
			}
			go s.run(channel, true)
		case "subsystem":
			if !s.options.ServeSFTP || string(request.Payload[4:]) != "sftp" {
				s.reply(request, false)
				continue
			}
			s.mutex.Lock()
			s.sftpOpened++
			s.mutex.Unlock()
			s.reply(request, true)
			go serveSFTP(channel)
		default:
			s.reply(request, false)
		}
	}
}

func serveSFTP(channel ssh.Channel) {
	server, err := pkgsftp.NewServer(channel)
	if err == nil {
		_ = server.Serve()
	}
	_ = channel.Close()
}

// SFTPOpened は、開いた SFTP の subsystem の数である。
func (s *testServer) SFTPOpened() int {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.sftpOpened
}

// openAgentChannels は、借りた agent のチャンネルを1本開き、そのあと ReopenAgentChannel から受け取るたびに開く。
func (s *testServer) openAgentChannels(connection ssh.Conn) {
	s.openAgent(connection)
	if s.options.ReopenAgentChannel == nil {
		return
	}
	for range s.options.ReopenAgentChannel {
		s.openAgent(connection)
	}
}

// openAgent は、借りた agent へリモート側から接続する。
func (s *testServer) openAgent(connection ssh.Conn) {
	channel, requests, err := connection.OpenChannel("auth-agent@openssh.com", nil)
	if err != nil {
		return
	}
	go ssh.DiscardRequests(requests)
	s.options.OnAgentChannel(channelConn{channel})
	_ = channel.Close()
}

func (s *testServer) run(channel ssh.Channel, command bool) {
	if command && s.options.OnExec != nil {
		s.options.OnExec(channel)
	} else if s.OnShell != nil {
		s.OnShell(channel)
	}
	if !s.options.OmitExitStatus {
		status := struct{ Status uint32 }{Status: uint32(s.ExitCode)}
		_, _ = channel.SendRequest("exit-status", false, ssh.Marshal(&status))
	}
	_ = channel.Close()
}

func answerExec(channel ssh.Channel, stdout string, status uint32) {
	// 本物のシェルのように、標準入力を終わりまで読んでから答える。読まずに閉じると、まだ書いている標準入力の
	// 送り先が無くなる。
	_, _ = io.Copy(io.Discard, channel)
	_, _ = io.WriteString(channel, stdout)
	exit := struct{ Status uint32 }{Status: status}
	_, _ = channel.SendRequest("exit-status", false, ssh.Marshal(&exit))
	_ = channel.Close()
}

func (s *testServer) reply(request *ssh.Request, ok bool) {
	if request.WantReply {
		_ = request.Reply(ok, nil)
	}
}

// 観測したものを読む。

func (s *testServer) PTY() (string, [2]uint32) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.ptyTerm, s.ptySize
}

func (s *testServer) PTYModes() ssh.TerminalModes {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	modes := make(ssh.TerminalModes, len(s.ptyModes))
	for opcode, value := range s.ptyModes {
		modes[opcode] = value
	}
	return modes
}

// EffectivePTYSize は、リモートの PTY が最後に持った寸法（列, 行）である。
func (s *testServer) EffectivePTYSize() [2]uint32 {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.ptyEffective
}

func (s *testServer) Sizes() [][2]uint32 {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return append([][2]uint32(nil), s.sizes...)
}

func (s *testServer) Env() []string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return append([]string(nil), s.env...)
}

func (s *testServer) Command() string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.command
}

// Commands は、届いた exec のコマンドを届いた順に返す。
func (s *testServer) Commands() []string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return append([]string(nil), s.commands...)
}

func (s *testServer) ShellRan() bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.shellRan
}

func (s *testServer) noteAttempt() {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.attempts++
}

func (s *testServer) noteKeyboardAnswers(answers []string) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.keyboardAnswers = append(s.keyboardAnswers, append([]string(nil), answers...))
}

// KeyboardAnswers は、keyboard-interactive の質問へ届いた答えを、届いた順に返す。
func (s *testServer) KeyboardAnswers() [][]string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return append([][]string(nil), s.keyboardAnswers...)
}

// KeepAlives は、接続そのものへ届いた keepalive の回数である。
func (s *testServer) KeepAlives() int {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.keepAlives
}

// Disconnected は、届いた要求を読み終えて終わった接続の数である。
func (s *testServer) Disconnected() int {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.disconnected
}

// Attempts は、認証がこのサーバーへ届いた回数である。
func (s *testServer) Attempts() int {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.attempts
}

func (s *testServer) Dialed() []string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return append([]string(nil), s.dialed...)
}

func parsePTY(payload []byte) (term string, width, height uint32, modes ssh.TerminalModes) {
	if len(payload) < 4 {
		return "", 0, 0, nil
	}
	length := binary.BigEndian.Uint32(payload)
	if uint32(len(payload)) < 4+length+20 {
		return "", 0, 0, nil
	}
	term = string(payload[4 : 4+length])
	rest := payload[4+length:]
	width, height = binary.BigEndian.Uint32(rest), binary.BigEndian.Uint32(rest[4:])
	modeLength := binary.BigEndian.Uint32(rest[16:])
	if uint32(len(rest)) < 20+modeLength {
		return "", 0, 0, nil
	}
	modes = ssh.TerminalModes{}
	encoded := rest[20 : 20+modeLength]
	for len(encoded) > 0 && encoded[0] != 0 {
		if len(encoded) < 5 {
			return "", 0, 0, nil
		}
		modes[encoded[0]] = binary.BigEndian.Uint32(encoded[1:])
		encoded = encoded[5:]
	}
	return term, width, height, modes
}

func parseWindowChange(payload []byte) (width, height uint32) {
	if len(payload) < 8 {
		return 0, 0
	}
	return binary.BigEndian.Uint32(payload), binary.BigEndian.Uint32(payload[4:])
}

func parseEnv(payload []byte) (name, value string) {
	if len(payload) < 4 {
		return "", ""
	}
	nameLength := binary.BigEndian.Uint32(payload)
	if uint32(len(payload)) < 4+nameLength+4 {
		return "", ""
	}
	name = string(payload[4 : 4+nameLength])
	rest := payload[4+nameLength:]
	valueLength := binary.BigEndian.Uint32(rest)
	if uint32(len(rest)) < 4+valueLength {
		return name, ""
	}
	return name, string(rest[4 : 4+valueLength])
}

// この検査が、テストサーバー自身が本物のハンドシェイクを終えることを言う。
// これが無いと、以下のすべての検査は「接続できないので何も起きなかった」を
// 通過として数えうる。
func TestTheTestServerCompletesAHandshake(t *testing.T) {
	_, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{signer.PublicKey()}})

	conn := server.Dial()
	client, channels, requests, err := ssh.NewClientConn(conn, "bastion:22", &ssh.ClientConfig{
		User:            "ops",
		Auth:            []ssh.AuthMethod{ssh.PublicKeys(signer)},
		HostKeyCallback: ssh.FixedHostKey(server.HostKey.PublicKey()),
		Timeout:         5 * time.Second,
	})
	if err != nil {
		t.Fatalf("handshake = %v", err)
	}
	defer func() { _ = client.Close() }()

	session, err := ssh.NewClient(client, channels, requests).NewSession()
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = session.Close() }()
	if err := session.Shell(); err != nil {
		t.Fatal(err)
	}
	if err := session.Wait(); err != nil {
		t.Fatalf("Wait = %v", err)
	}
	if !server.ShellRan() {
		t.Error("the server never saw a shell request")
	}
}
