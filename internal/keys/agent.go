package keys

import (
	"context"
	"fmt"
	"net"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"sshc/internal/platform"
)

// defaultAgentTimeout は、agent との往復ひとつに掛ける上限である。
//
// ソケットの向こうは同じマシンの別プロセスであり、応答しないなら壊れている。
const defaultAgentTimeout = 10 * time.Second

// Agent は、ユーザーの ssh-agent とプロトコルで直接通信する。
//
// 外部のプログラムは起動しない。接続の公開鍵認証も同じソケットから鍵を読むので、
// 同じソケットに二つの通信方式を持たない。
//
// パスフレーズは、このプロセスの中で鍵を復号してから登録する。シークレットを子プロセスへ
// 渡すことはない。
type Agent struct {
	// Socket は agent の宛先を返す。Unix は SSH_AUTH_SOCK の値、Windows は固定の
	// named pipe である。空なら agent は設定されていない。
	Socket func() string
	// Dial はその宛先を開く。nil なら開かず ErrAgentUnavailable を返す。
	Dial    func(ctx context.Context, address string) (net.Conn, error)
	Timeout time.Duration
}

// NewAgent は、この環境の ssh-agent に接続するアダプタを返す。
//
// どこへ接続するかは OS ごとに違う。Unix は SSH_AUTH_SOCK の指す unix ソケット
// で、Windows は固定の named pipe である。その差は agent_unix.go と
// agent_windows.go が持ち、ここから先のプロトコルは同じひとつである。
// Keys 画面の登録と、接続の公開鍵認証・agent 転送（sshclient.AgentConnector）
// は、どちらもここで組んだ値を使う。宛先の決め方を二か所に持たない。
func NewAgent(lookup func(string) (string, bool)) Agent {
	return newPlatformAgent(lookup)
}

// NewAgentAt は、address の agent に接続するアダプタを返す。設定の IdentityAgent が、
// 既定の agent の代わりに名指した agent である。
//
// 開き方は NewAgent と同じで、Unix はソケットの相手、Windows は pipe の持ち主を確かめる。
// 宛先を書いたのは、ユーザーだけが書ける ~/.ssh/config である。
func NewAgentAt(address string) Agent {
	agent := newPlatformAgent(nil)
	agent.Socket = func() string { return address }
	return agent
}

// Available は、このプロセスが agent に到達できるかを報告する。
//
// 開けるかどうかで返す。変数があることは、その先に誰かがいることを
// 意味しない。死んだターミナルが残した SSH_AUTH_SOCK は、いつまでも残る。
func (a Agent) Available(ctx context.Context) bool {
	conn, err := a.open(ctx)
	if err != nil {
		return false
	}
	_ = conn.Close()
	return true
}

func (a Agent) List(ctx context.Context) ([]platform.AgentIdentity, error) {
	conn, err := a.open(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = conn.Close() }()

	loaded, err := agent.NewClient(conn).List()
	if err != nil {
		return nil, fmt.Errorf("%w: %s", platform.ErrAgentRejected, err)
	}
	identities := make([]platform.AgentIdentity, 0, len(loaded))
	for _, key := range loaded {
		public, err := ssh.ParsePublicKey(key.Blob)
		if err != nil {
			continue
		}
		identities = append(identities, platform.AgentIdentity{
			Bits:        publicKeyBits(public),
			Fingerprint: ssh.FingerprintSHA256(public),
			Comment:     key.Comment,
			Algorithm:   public.Type(),
		})
	}
	return identities, nil
}

// Add は秘密鍵を 1 つ読み込ませる。
//
// 鍵の復号はここで行う。agent が受け取るのは復号済みの鍵であり、パスフレーズ
// そのものは agent へ渡らない。agent プロトコルが求めるのは復号済みの鍵だけである。
func (a Agent) Add(ctx context.Context, request platform.AgentAddRequest) error {
	private, err := DecodePrivateKey(request.PrivateKey, request.Passphrase)
	if err != nil {
		return err
	}

	conn, err := a.open(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	added := agent.AddedKey{PrivateKey: private, Comment: request.Comment}
	if request.LifetimeSeconds > 0 {
		added.LifetimeSecs = uint32(request.LifetimeSeconds)
	}
	if err := agent.NewClient(conn).Add(added); err != nil {
		return fmt.Errorf("%w: %s", platform.ErrAgentRejected, err)
	}
	return nil
}

// Remove は、その公開鍵が指す鍵を agent から外す。
func (a Agent) Remove(ctx context.Context, publicKey []byte) error {
	public, _, _, _, err := ssh.ParseAuthorizedKey(publicKey)
	if err != nil {
		return fmt.Errorf("%w: %s", ErrNotPublicKey, err)
	}

	conn, err := a.open(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = conn.Close() }()

	if err := agent.NewClient(conn).Remove(public); err != nil {
		return fmt.Errorf("%w: %s", platform.ErrAgentRejected, err)
	}
	return nil
}

// Address は、いまの宛先を返す。空なら agent は設定されていない。
func (a Agent) Address() string {
	if a.Socket == nil {
		return ""
	}
	return a.Socket()
}

// Connect は、接続の公開鍵認証と agent 転送のために agent を開く。
//
// 開くまでは Timeout で区切るが、開いた後の読み書きには期限を付けない。
// 署名の要求は、認証の途中や転送のあいだのいつ来るか分からないからである。
func (a Agent) Connect(ctx context.Context) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, a.timeout())
	defer cancel()
	return a.dial(ctx)
}

// open は、Keys 画面の一往復のために agent を開き、読み書きにも同じ期限を付ける。
func (a Agent) open(ctx context.Context) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, a.timeout())
	defer cancel()
	conn, err := a.dial(ctx)
	if err != nil {
		return nil, err
	}
	if deadline, ok := ctx.Deadline(); ok {
		_ = conn.SetDeadline(deadline)
	}
	return conn, nil
}

func (a Agent) timeout() time.Duration {
	if a.Timeout <= 0 {
		return defaultAgentTimeout
	}
	return a.Timeout
}

func (a Agent) dial(ctx context.Context) (net.Conn, error) {
	socket := a.Address()
	if socket == "" {
		return nil, platform.ErrAgentUnavailable
	}
	if a.Dial == nil {
		// 既定を持たない。ここで unix ソケットへ落とすと、Windows で
		// Dial を配線し忘れた日に「unix ソケットが開けない」という、その OS に
		// 存在しない理由が返る。宛先を知っているのは組み立てた側だけである。
		return nil, platform.ErrAgentUnavailable
	}
	conn, err := a.Dial(ctx, socket)
	if err != nil {
		// 改行を含めず 1 行で包む。この文は agent 転送の失敗として、ターミナルへも
		// そのまま出る。
		return nil, fmt.Errorf("%w: %w", platform.ErrAgentUnavailable, err)
	}
	return conn, nil
}
