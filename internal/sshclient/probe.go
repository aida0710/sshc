package sshclient

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"
)

// Probe は、認証だけを試した結果である。
type Probe struct {
	// Method は通った認証方式。空なら、どれも通らなかった。
	//
	// どの鍵で通ったかは言わない。公開鍵認証では、鍵の一覧を渡したあと
	// どれを使うかを決めるのは相手であり、こちらはその判断を見ていない。
	Method string
	// Tried は、こちらから試した方式を試した順に並べたもの。
	Tried []string
	// Banner はサーバーが送った文言。空でありうる。
	Banner string
	// Elapsed は接続を始めてから結果が出るまで。
	Elapsed time.Duration
}

// defaultProbeTimeout は、認証テスト1回の上限である。接続先と踏み台の接続、鍵交換、認証を合わせて数える。認証には
// ConnectTimeout を掛けないので、認証の返事をしない相手で待ち続けないためにある。
const defaultProbeTimeout = 20 * time.Second

// Probe は、接続して認証だけを試し、チャンネルを開かずに閉じる。
//
// 保存済みの認証情報は対話接続と同じ認証の処理で使うが、追加質問は拒否する。
// パスフレーズもパスワードもターミナルには出ず、入力も待たない。これは「上限つきで
// 非対話」というこの検査の約束をそのまま引き継いでいる。上限は ProbeTimeout で、
// VPN ルートの起動と承認を待つあいだは数えない。そのあいだも、ctx を取り消せば終わる。
func (d Dialer) Probe(ctx context.Context, target Target) (Probe, error) {
	started := time.Now()

	// 未知のホストを暗黙に受け入れない。StrictHostKeyChecking=yes 相当である。
	// 検査のために信頼を増やしてはならない。
	strict := requireKnownHosts(target)

	recorder := &methodRecorder{}
	auth := d.Auth
	auth.Observe = recorder.note
	authentication := newHandshakeAuthentication(auth, strict, noPrompt)
	defer authentication.close()
	if len(authentication.methods) == 0 {
		return Probe{Elapsed: time.Since(started)}, ErrNoAuthMethod
	}

	limited, limit := d.limitingProbe(ctx, strict)
	defer limit.stop()
	client, closers, err := limited.probeChain(limit.ctx, strict, authentication, recorder)
	if err != nil {
		return Probe{Tried: recorder.tried(), Banner: recorder.banner(), Elapsed: time.Since(started)}, limit.explain(err)
	}
	closeAll(append(closers, client))

	return Probe{
		Method:  recorder.last(),
		Tried:   recorder.tried(),
		Banner:  recorder.banner(),
		Elapsed: time.Since(started),
	}, nil
}

// probeLimit は、認証テスト1回の上限を数えている ctx である。
type probeLimit struct {
	ctx  context.Context
	stop func()
}

// limitingProbe は、上限を数え始め、その上限に合わせて接続する Dialer を返す。
//
// VPN ルートの起動（イメージの作成、スマートフォンでの承認）には上限より長くかかることがあり、ルートの側が自分の
// 上限で待つ。そこで VPN を通る接続では、ルートを待つあいだは数えず、ルートができてから同じ長さを数え直す
// （ターミナルの接続の openWithTimeout と同じ考えである）。
//
// VPN を通らない接続には、期限付きの ctx を渡す。止められる期限（connectDeadline）では、net.Dialer が
// 「i/o timeout」ではなく取り消しとして失敗を返すからである。
func (d Dialer) limitingProbe(ctx context.Context, target Target) (Dialer, probeLimit) {
	timeout := d.ProbeTimeout
	if timeout <= 0 {
		timeout = defaultProbeTimeout
	}
	if d.DialVPN == nil || !target.passesThroughVPN() {
		limited, cancel := context.WithTimeout(ctx, timeout)
		return d, probeLimit{ctx: limited, stop: cancel}
	}
	deadline := startConnectDeadline(ctx, timeout, timeout)
	dialVPN := d.DialVPN
	d.DialVPN = func(ctx context.Context, profile, address string) (net.Conn, error) {
		deadline.pause()
		defer deadline.resume()
		return dialVPN(ctx, profile, address)
	}
	return d, probeLimit{ctx: deadline.ctx, stop: deadline.stop}
}

// explain は、ctx が終わったために失敗したときに、終わった理由（上限か、呼び出し側の取り消しか）を失敗に添える。
// connectDeadline の期限で止めた接続は、そのままでは取り消しにしか見えない。
func (limit probeLimit) explain(err error) error {
	if limit.ctx.Err() == nil {
		return err
	}
	if cause := context.Cause(limit.ctx); !errors.Is(err, cause) {
		return fmt.Errorf("%w: %w", cause, err)
	}
	return err
}

// passesThroughVPN は、接続先か、途中の踏み台が VPN ルートを通るかを返す。
func (t Target) passesThroughVPN() bool {
	return t.VPN != "" || slices.ContainsFunc(t.JumpRoute(), func(hop Target) bool { return hop.VPN != "" })
}

// probeChain は、ProxyJump の手前側へ普通に接続してから、最後の一段だけを
// 記録付きで接続する。
//
// 手前のホップも認証を要求するが、応答したい問いは「最後のホストに認証できるか」
// である。手前で止まったなら、止まった踏み台の名前を添えた失敗を返す。添えないと、最後のホストの失敗に見える。
func (d Dialer) probeChain(
	ctx context.Context, target Target, authentication *handshakeAuthentication, recorder *methodRecorder,
) (*ssh.Client, []io.Closer, error) {
	through, opened, err := d.connectJumpHosts(ctx, target.JumpRoute(), noPrompt, nil)
	if err != nil {
		return nil, nil, err
	}

	if target.Algorithms.Problem != nil {
		closeAll(opened)
		return nil, nil, target.Algorithms.Problem
	}
	timeout := target.connectTimeout()
	conn, deadline, err := d.openWithTimeout(ctx, hopDial{target: target, through: through}, timeout)
	if err != nil {
		closeAll(opened)
		return nil, nil, err
	}
	defer deadline.stop()
	recorder.stopAtAuthentication(deadline)
	hostKeys := d.HostKeys.lookup(target)
	config := &ssh.ClientConfig{
		Config:          target.Algorithms.config(),
		User:            target.User,
		HostKeyCallback: hostKeys.callback(nil, nil),
		// 認証テストは、実接続と同じ鍵の種類を名乗る。既定の順序に任せると、
		// 三種類の鍵を持つホストが known_hosts にある 1 行とは違う種類を出し、
		// 実際には接続できるホストを host_key_changed と報告しうる。検査が本番と
		// 違う条件で接続するなら、それは検査ではない。
		HostKeyAlgorithms: hostKeys.algorithms(),
		BannerCallback:    recorder.noteBanner,
		Timeout:           timeout,
	}
	authentication.configure(deadline.ctx, config)
	connection, channels, requests, err := newClientConn(deadline.ctx, &receivingConn{Conn: conn}, target.Address(), config)
	if err != nil {
		closeAll(opened)
		return nil, nil, authentication.explain(err)
	}
	return ssh.NewClient(connection, channels, requests), opened, nil
}

// methodRecorder は、どの方式がいつ試されたかを見る。
//
// x/crypto は「どれで通ったか」を返さないが、方式は順に試され、通った時点で
// ハンドシェイクが終わる。だから最後に呼ばれた方式が通った方式である。推測ではない。
type methodRecorder struct {
	mutex    sync.Mutex
	attempts []string
	message  string
	// deadline は、最後のホップの ConnectTimeout を数える時計である。接続するまでは nil。
	deadline *connectDeadline
}

// stopAtAuthentication は、最初の方式を試した時点で deadline を止めさせる。ターミナルの接続と同じく、ConnectTimeout は
// 認証には掛けない。試せる方式があるかは接続の前に確かめるので、この記録は時計より先にできる。
func (r *methodRecorder) stopAtAuthentication(deadline *connectDeadline) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	r.deadline = deadline
}

func (r *methodRecorder) note(name string) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	r.attempts = append(r.attempts, name)
	if r.deadline != nil {
		r.deadline.authenticationStarted()
	}
}

func (r *methodRecorder) noteBanner(message string) error {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	r.message = strings.TrimSpace(message)
	return nil
}

func (r *methodRecorder) tried() []string {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	return append([]string(nil), r.attempts...)
}

func (r *methodRecorder) last() string {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	if len(r.attempts) == 0 {
		return ""
	}
	return r.attempts[len(r.attempts)-1]
}

func (r *methodRecorder) banner() string {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	return r.message
}

// ErrNoAuthMethod は、試せる認証方式がひとつも無いことを報告する。
//
// 鍵も agent も無く、尋ねる先も無い接続である。接続できなかったのではなく、
// 差し出すものが何も無かったので、失敗の理由としては別物である。
var ErrNoAuthMethod = errors.New("no authentication method is available for this connection")
