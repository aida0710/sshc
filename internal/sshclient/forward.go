package sshclient

import (
	"context"
	"errors"
	"io"
	"net"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"sshc/internal/connectionlog"
	"sshc/internal/netaccept"
	"sshc/internal/terminal"
)

// LoopbackHost は、転送が要求する待ち受けアドレスである。
//
// OpenSSH は `LocalForward 0.0.0.0:8080` や `GatewayPorts yes` で他のマシンへ
// 開けるが、ローカルでは開かず、逆向き転送でもSSH接続先へこのアドレスだけを
// 要求する。外部へ意図せず公開される面を増やさないためである。逆向き転送の
// 待ち受け設定を適用するのはSSHサーバーで、送信元の検査はremoteForwardが行う。
const LoopbackHost = "127.0.0.1"

// ErrInvalidForward は、読めない転送の指定を報告する。
var ErrInvalidForward = errors.New("that is not a forwarding specification this client understands")

// ForwardSpec は、設定に書かれた転送ひとつである。
type ForwardSpec struct {
	Kind string
	// ListenPort は待ち受けポート。remote はSSH接続先で開く。
	ListenPort string
	// Requested は、設定が bind したいと書いたアドレス。ループバック以外なら
	// 束ねたことを notice にする。
	Requested string
	// To は転送先。dynamic では空。
	To string
}

// Bound は、要求された bind がループバックへ束ねられたかを報告する。
func (s ForwardSpec) Bound() bool {
	return s.Requested != "" && !isLoopback(s.Requested)
}

// Address は、待ち受けを要求する場所である。
func (s ForwardSpec) Address() string { return net.JoinHostPort(LoopbackHost, s.ListenPort) }

// SharesListener は、2つの転送が同じマシンの同じポートで待ち受けるかを返す。待ち受けは LoopbackHost だけなので、設定に
// 書いたアドレスが違っても重なる。リモート転送はSSH接続先で待ち受けるので、ほかの種類とは重ならない。
func (s ForwardSpec) SharesListener(other ForwardSpec) bool {
	sameMachine := (s.Kind == terminal.ForwardRemote) == (other.Kind == terminal.ForwardRemote)
	return sameMachine && s.ListenPort == other.ListenPort
}

// forwardParsers は、転送を書くキーワード（小文字）ごとの、値の読み方である。
var forwardParsers = map[string]func(string) (ForwardSpec, error){
	"localforward":   ParseLocalForward,
	"remoteforward":  ParseRemoteForward,
	"dynamicforward": ParseDynamicForward,
}

// ParseForward は、設定の1行に書いた転送を読む。転送のキーワードでないときと、値を読めないときは ErrInvalidForward を
// 返す。
func ParseForward(keyword, value string) (ForwardSpec, error) {
	parse, isForward := forwardParsers[strings.ToLower(keyword)]
	if !isForward {
		return ForwardSpec{}, ErrInvalidForward
	}
	return parse(value)
}

// ParseLocalForward は `LocalForward` の値を読む。
//
//	8080 10.0.0.5:80
//	127.0.0.1:8080 10.0.0.5:80
//	[::1]:8080 [fd00::1]:80
func ParseLocalForward(value string) (ForwardSpec, error) {
	fields := strings.Fields(value)
	if len(fields) != 2 {
		return ForwardSpec{}, ErrInvalidForward
	}
	host, port, err := splitListen(fields[0])
	if err != nil {
		return ForwardSpec{}, err
	}
	if _, _, err := net.SplitHostPort(fields[1]); err != nil {
		return ForwardSpec{}, ErrInvalidForward
	}
	return ForwardSpec{Kind: terminal.ForwardLocal, ListenPort: port, Requested: host, To: fields[1]}, nil
}

// ParseDynamicForward は `DynamicForward` の値を読む。listen 側だけを取る。
func ParseDynamicForward(value string) (ForwardSpec, error) {
	fields := strings.Fields(value)
	if len(fields) != 1 {
		return ForwardSpec{}, ErrInvalidForward
	}
	host, port, err := splitListen(fields[0])
	if err != nil {
		return ForwardSpec{}, err
	}
	return ForwardSpec{Kind: terminal.ForwardDynamic, ListenPort: port, Requested: host}, nil
}

// splitListen は `port`、`host:port`、`[v6]:port` を分ける。
func splitListen(field string) (host, port string, err error) {
	if !strings.Contains(field, ":") {
		if !validPort(field) {
			return "", "", ErrInvalidForward
		}
		return "", field, nil
	}
	host, port, splitErr := net.SplitHostPort(field)
	if splitErr != nil || !validPort(port) {
		return "", "", ErrInvalidForward
	}
	return host, port, nil
}

func validPort(value string) bool {
	number, err := strconv.Atoi(value)
	return err == nil && number > 0 && number <= 65535
}

// isLoopback は、その名前がこのマシンだけを指すかを報告する。
func isLoopback(host string) bool {
	switch strings.ToLower(host) {
	case "", "localhost":
		return true
	}
	address := net.ParseIP(host)
	return address != nil && address.IsLoopback()
}

// forwards は、ひとつのセッションが開いた転送の全体である。
type forwards struct {
	// retrying は、開き直す操作を1つずつにする。同じ転送を2つの画面から同時に開き直しても、あとの操作は、
	// 先の操作が開いた転送を見る。
	retrying sync.Mutex

	mutex  sync.Mutex
	opened []managedForward
	next   uint64
	closed bool
}

type managedForward struct {
	view terminal.Forward
	// spec は、開けなかった転送を同じ中身で開き直すために残す。agent の転送では空。
	spec     ForwardSpec
	listener net.Listener
	// resource owns an agent connection or a remote listener and its active sockets.
	resource io.Closer
}

func (f *forwards) nextID() string {
	f.next++
	return "pf-" + strconv.FormatUint(f.next, 10)
}

// note は、listener を持たない転送（開けなかったもの）を一覧に載せる。
func (f *forwards) note(entry managedForward) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	f.place(entry)
}

// place は、転送を一覧に載せ、その ID を返す。ID のある転送は、一覧の同じ ID の項目と入れ替える。
// mutex を持って呼ぶ。
func (f *forwards) place(entry managedForward) string {
	if entry.view.ID == "" {
		entry.view.ID = f.nextID()
		f.opened = append(f.opened, entry)
		return entry.view.ID
	}
	for at := range f.opened {
		if f.opened[at].view.ID == entry.view.ID {
			f.opened[at] = entry
			break
		}
	}
	return entry.view.ID
}

func (f *forwards) list() []terminal.Forward {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	result := make([]terminal.Forward, 0, len(f.opened))
	for _, entry := range f.opened {
		result = append(result, entry.view)
	}
	return result
}

// close は、開いた listener をすべて閉じる。
//
// 閉じ忘れたポートは、そのプロセスが終了するまで埋まる。
func (f *forwards) close() {
	f.mutex.Lock()
	f.closed = true
	closers := make([]io.Closer, 0, len(f.opened))
	for _, entry := range f.opened {
		if entry.listener != nil {
			closers = append(closers, entry.listener)
		}
		if entry.resource != nil {
			closers = append(closers, entry.resource)
		}
	}
	f.mutex.Unlock()
	for _, closer := range closers {
		if remote, ok := closer.(*remoteForward); ok {
			_ = remote.closeAfterTransport()
		} else {
			_ = closer.Close()
		}
	}
}

// open は、この接続の上に設定が求めた転送を開く。
//
// 開けなかった転送があっても接続は続ける。ポートが埋まっているのは普通の
// 出来事であり、それを理由にセッションごと失う方が困る。理由の語はその転送の
// Problem に残り、エラーの文は接続ログに 1 行出る。
func (f *forwards) open(client *ssh.Client, specs []ForwardSpec, trace *tracer) {
	for _, spec := range specs {
		f.openFromConfig(client, spec, trace)
	}
}

// forwardOrigin は、転送を開いたきっかけである。一覧で一時転送かどうかを見分ける
// ために、転送の項目へ残す。
type forwardOrigin int

const (
	// forwardFromConfig は、SSH設定に保存した転送である。
	forwardFromConfig forwardOrigin = iota
	// forwardTemporary は、ユーザーが接続中に求めた一時転送である。
	forwardTemporary
)

// openFromConfig は、設定の転送を1つ開き、その結果を接続ログへ1行書く。
// 開けなかった転送も、理由を読めるよう一覧に残す。
func (f *forwards) openFromConfig(client *ssh.Client, spec ForwardSpec, trace *tracer) {
	entry, err := f.listen(client, spec, newForwardEntry(spec, forwardFromConfig))
	switch {
	case errors.Is(err, terminal.ErrNotConnected):
		// 接続がもう閉じているので、一覧にもターミナルにも残す先が無い。
		return
	case err != nil:
		f.note(managedForward{view: entry, spec: spec})
		trace.announce("%sのポート転送を開始できませんでした：%s", listenPlace(spec), describeListenFailure(entry.Problem, err))
		trace.say(connectionlog.Detailed, "失敗の詳細：%v", err)
	default:
		trace.announce("ポート転送を開始しました：%s", describe(spec))
	}
}

// startTemporary は、ユーザーが接続中に求めた一時転送を開く。失敗は呼び出し元へ返す
// だけにし、誤解を招く項目を一覧に残さない。
func (f *forwards) startTemporary(client *ssh.Client, spec ForwardSpec) (terminal.Forward, error) {
	return f.listen(client, spec, newForwardEntry(spec, forwardTemporary))
}

// retry は、開けなかった転送を、一覧の同じ項目のまま開き直す。もう開いている転送は、そのまま返す。
// また開けなければ、項目の理由を新しいものに替える。
func (f *forwards) retry(client *ssh.Client, id string) (terminal.Forward, error) {
	f.retrying.Lock()
	defer f.retrying.Unlock()
	known, found := f.find(id)
	switch {
	case !found:
		return terminal.Forward{}, terminal.ErrForwardNotFound
	case known.view.Problem == "":
		return known.view, nil
	case known.view.Kind == terminal.ForwardAgent:
		// agent の転送は、シェルを始める前に接続先へ求める。始まったシェルには足せない。
		return terminal.Forward{}, terminal.ErrForwardUnavailable
	}
	entry, err := f.listen(client, known.spec, known.view)
	if err != nil && !errors.Is(err, terminal.ErrNotConnected) {
		f.note(managedForward{view: entry, spec: known.spec})
	}
	return entry, err
}

func (f *forwards) find(id string) (managedForward, bool) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	for _, entry := range f.opened {
		if entry.view.ID == id {
			return entry, true
		}
	}
	return managedForward{}, false
}

// newForwardEntry は、まだ一覧に載せていない転送の項目を作る。
func newForwardEntry(spec ForwardSpec, origin forwardOrigin) terminal.Forward {
	return terminal.Forward{
		Kind: spec.Kind, Listen: spec.Address(), To: spec.To,
		Temporary: origin == forwardTemporary,
	}
}

// listen は、転送の listener を1つ開いて entry を一覧に載せ、届く接続を流し始める。
// 開けなかったときは、Problem に理由を入れた項目を一覧に載せずに返す。
func (f *forwards) listen(client *ssh.Client, spec ForwardSpec, entry terminal.Forward) (terminal.Forward, error) {
	var listener net.Listener
	var err error
	if spec.Kind == terminal.ForwardRemote {
		listener, err = listenRemoteForward(client, spec.Address())
	} else {
		listener, err = net.Listen("tcp", spec.Address())
	}
	if err != nil {
		entry.Problem = ListenProblem(err)
		if spec.Kind == terminal.ForwardRemote {
			entry.Problem = remoteListenProblem(err)
		}
		return entry, err
	}

	f.mutex.Lock()
	if f.closed {
		f.mutex.Unlock()
		if spec.Kind == terminal.ForwardRemote {
			ctx, cancel := context.WithCancel(context.Background())
			cancel()
			_ = closeRemoteForwardListener(ctx, client, listener)
		} else {
			_ = listener.Close()
		}
		return terminal.Forward{}, terminal.ErrNotConnected
	}
	entry.Problem = ""
	entry.Listen = listener.Addr().String()
	managed := managedForward{view: entry, spec: spec, listener: listener}
	var remote *remoteForward
	if spec.Kind == terminal.ForwardRemote {
		remote = newRemoteForward(listener, spec.To, client)
		managed.listener = nil
		managed.resource = remote
	}
	entry.ID = f.place(managed)
	f.mutex.Unlock()
	if remote != nil {
		go remote.accept()
	} else {
		go accept(listener, client, spec)
	}
	return entry, nil
}

func (f *forwards) stop(id string) error {
	f.mutex.Lock()
	index := -1
	var closer io.Closer
	for at, entry := range f.opened {
		if entry.view.ID == id {
			index = at
			closer = entry.listener
			if entry.view.Kind == terminal.ForwardRemote {
				closer = entry.resource
			}
			break
		}
	}
	if index < 0 {
		f.mutex.Unlock()
		return terminal.ErrForwardNotFound
	}
	if closer == nil {
		f.mutex.Unlock()
		return terminal.ErrForwardUnavailable
	}
	f.opened = append(f.opened[:index], f.opened[index+1:]...)
	f.mutex.Unlock()
	return closer.Close()
}

// describe は、接続ログに書く転送の中身（待ち受けるアドレスと転送先）を返す。
func describe(spec ForwardSpec) string {
	if spec.Kind == terminal.ForwardDynamic {
		return listenPlace(spec) + "（SOCKS5プロキシ）"
	}
	return listenPlace(spec) + " → " + spec.To
}

// listenPlace は、転送がどのマシンのどのアドレスで待ち受けるかを返す。
func listenPlace(spec ForwardSpec) string {
	if spec.Kind == terminal.ForwardRemote {
		return "SSH接続先の" + spec.Address()
	}
	return spec.Address()
}

// maxConcurrentForwardConnections は、ひとつの listener が同時に扱う接続数である。
//
// loopback は外のマシンから隠す境界であり、同じマシンの別ユーザーを隔離する境界では
// ない。共有マシンの別ユーザーが接続を握ったままにしても、SSH セッション全体の
// goroutine とファイル記述子を際限なく増やせないようにする。
const maxConcurrentForwardConnections = 64

// accept は、開いた listener に届く接続を、この SSH の上へ流し続ける。
// listener が閉じたら（セッションが終わったら）戻る。
func accept(listener net.Listener, client *ssh.Client, spec ForwardSpec) {
	netaccept.Serve(listener, maxConcurrentForwardConnections, func(local net.Conn) {
		serve(local, client, spec)
	})
}

const (
	// lingeringDrainTimeout は、断ったあとに相手の読み残しを読み捨てる締切。
	lingeringDrainTimeout = time.Second
	// lingeringDrainBytes は、断ったあとに読み捨てる量の上限。SOCKS5 の挨拶と要求は
	// 合わせても 600 バイトに満たないので、読み残しはこれで空になる。
	lingeringDrainBytes = 4096
)

// lingeringClose は、最後に書いたものが相手に届く見込みを作ってから閉じる。
//
// 順番が要点である: 先に FIN を送って「もう書かない」と伝え、それから残りを
// 読み捨てる。未読を空にしてから閉じるので RST にならない。
//
// 際限なく読まない。相手が流し続けるなら、こちらが断った事実は既に
// 書き終えている。上限と締切の両方を置く。
func lingeringClose(conn net.Conn) {
	if half, ok := conn.(interface{ CloseWrite() error }); ok {
		_ = half.CloseWrite()
	}
	_ = conn.SetReadDeadline(time.Now().Add(lingeringDrainTimeout))
	_, _ = io.Copy(io.Discard, io.LimitReader(conn, lingeringDrainBytes))
}

func serve(local net.Conn, client *ssh.Client, spec ForwardSpec) {
	defer func() { _ = local.Close() }()

	destination := spec.To
	if spec.Kind == terminal.ForwardDynamic {
		asked, err := readSOCKS5(local)
		if err != nil {
			// 断りを届けてから閉じる。readSOCKS5 は要求を最後まで
			// 読まずに断るので、受信バッファに未読が残る。そのまま閉じると
			// TCP は FIN ではなく RST を送り、RST を受けた側は受信済みの
			// データを捨てる 。直前に書いた断りが、相手に届かずに消える。
			//
			// Linux と macOS では、たいてい相手が先に読み終えているので
			// 表に出なかった。Windows で出た。プロトコルの側が正しく、
			// 運が良かっただけである。
			lingeringClose(local)
			return
		}
		destination = asked
	}

	remote, err := client.Dial("tcp", destination)
	if err != nil {
		// この 1 本だけを閉じる。listener は実行中。
		return
	}
	defer func() { _ = remote.Close() }()
	relayForward(local, remote)
}

func relayForward(local, remote net.Conn) {
	// 片方向が終わっても、もう片方向の残りを届けてから閉じる。書き終えて
	// から応答を待つクライアント（shutdown(SHUT_WR) する HTTP client など）は、
	// 片方向の EOF で両方向を切ると応答を失う。
	done := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(remote, local)
		closeWrite(remote)
		done <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(local, remote)
		closeWrite(local)
		done <- struct{}{}
	}()
	<-done
	<-done
}

// closeWrite は、送信側だけを閉じられる接続ならそうし、できなければ何もしない。
// 受信側は相手の EOF まで開いたままにする。
func closeWrite(conn net.Conn) {
	if half, ok := conn.(interface{ CloseWrite() error }); ok {
		_ = half.CloseWrite()
	}
}

// agentForwardingFailedNotice は、ssh-agent 転送を開始できなかったときの接続ログの行の
// 書き出しである。理由はこのあとに続ける。
const agentForwardingFailedNotice = "ssh-agent転送を開始できませんでした"

// forwardAgent は、こちらの agent をリモートへ貸す。
//
// 鍵そのものは渡らない。渡るのは鍵を使う権利である。リモートのプロセスが
// 署名を求めると、その要求はこのチャンネルを通ってこちらの agent へ届く。
// agent への接続は SSH 接続が閉じるまで生かし、forwards.close で閉じる。
// x/crypto の ForwardToAgent は自分では閉じないので、ここで持たないと漏れる。
func (f *forwards) forwardAgent(ctx context.Context, client *ssh.Client, session *ssh.Session, connector AgentConnector, trace *tracer) {
	entry := terminal.Forward{Kind: terminal.ForwardAgent}
	if connector == nil || connector.Address() == "" {
		entry.Problem = terminal.ForwardProblemAgentUnreachable
		trace.announce("%s。接続できるssh-agentがありません。", agentForwardingFailedNotice)
		f.note(managedForward{view: entry})
		return
	}
	conn, err := connector.Connect(ctx)
	if err != nil {
		entry.Problem = terminal.ForwardProblemAgentUnreachable
		// 理由は agent の実装が書いた文で、改行を含みうる。announce は行ごとに
		// 接続ログの印を付け、CRLF で終える。
		trace.announce("%s。ssh-agentに接続できません：%v", agentForwardingFailedNotice, err)
		f.note(managedForward{view: entry})
		return
	}
	if err := agent.ForwardToAgent(client, agent.NewClient(conn)); err != nil {
		entry.Problem = terminal.ForwardProblemFailed
		trace.announce("%s：%v", agentForwardingFailedNotice, err)
		_ = conn.Close()
		f.note(managedForward{view: entry})
		return
	}
	if err := agent.RequestAgentForwarding(session); err != nil {
		entry.Problem = terminal.ForwardProblemFailed
		trace.announce("%s：%v", agentForwardingFailedNotice, err)
		_ = conn.Close()
		f.note(managedForward{view: entry})
		return
	}
	trace.announce("ssh-agent転送を開始しました。")
	f.mutex.Lock()
	if f.closed {
		f.mutex.Unlock()
		_ = conn.Close()
		return
	}
	entry.ID = f.nextID()
	f.opened = append(f.opened, managedForward{view: entry, resource: conn})
	f.mutex.Unlock()
}
