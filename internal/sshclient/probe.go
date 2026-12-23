package sshclient

import (
	"context"
	"errors"
	"io"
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

// Probe は、接続して認証だけを試し、チャンネルを開かずに閉じる。
//
// 保存済みの認証情報は対話接続と同じ認証の処理で使うが、追加質問は拒否する。
// パスフレーズもパスワードもターミナルには出ず、入力も待たない。これは「上限つきで
// 非対話」というこの検査の約束をそのまま引き継いでいる。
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

	client, closers, err := d.probeChain(ctx, strict, authentication, recorder)
	if err != nil {
		return Probe{Tried: recorder.tried(), Banner: recorder.banner(), Elapsed: time.Since(started)}, err
	}
	closeAll(append(closers, client))

	return Probe{
		Method:  recorder.last(),
		Tried:   recorder.tried(),
		Banner:  recorder.banner(),
		Elapsed: time.Since(started),
	}, nil
}

// probeChain は、ProxyJump の手前側へ普通に接続してから、最後の一段だけを
// 記録付きで接続する。
//
// 手前のホップも認証を要求するが、応答したい問いは「最後のホストに認証できるか」
// である。手前で止まったなら、それはそのまま失敗として返る。
func (d Dialer) probeChain(
	ctx context.Context, target Target, authentication *handshakeAuthentication, recorder *methodRecorder,
) (*ssh.Client, []io.Closer, error) {
	var through *jumpHost
	var opened []io.Closer
	for _, hop := range target.JumpRoute() {
		client, err := d.connectOne(ctx, hopConnection{
			hopDial: hopDial{target: hop, through: through}, prompt: noPrompt, number: 1, count: 1,
		})
		if err != nil {
			closeAll(opened)
			return nil, nil, err
		}
		opened = append(opened, client)
		through = &jumpHost{client: client, name: connectionTarget(hop)}
	}

	if target.Algorithms.Problem != nil {
		closeAll(opened)
		return nil, nil, target.Algorithms.Problem
	}
	timeout := target.connectTimeout()
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	conn, err := d.open(ctx, target, through, nil)
	if err != nil {
		closeAll(opened)
		return nil, nil, err
	}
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
	authentication.configure(ctx, config)
	connection, channels, requests, err := newClientConn(ctx, &receivingConn{Conn: conn}, target.Address(), config)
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
}

func (r *methodRecorder) note(name string) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	r.attempts = append(r.attempts, name)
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
