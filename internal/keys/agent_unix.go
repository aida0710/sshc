//go:build unix

package keys

import (
	"context"
	"errors"
	"fmt"
	"net"
	"os"
)

// ErrUntrustedAgentOwner は、agent のソケットを待ち受けているのが、鍵を渡してよい相手ではないことを表す。
var ErrUntrustedAgentOwner = errors.New("the ssh-agent socket is served by an untrusted user")

// errAgentOwnerNotChecked は、この OS では agent のソケットの相手を確かめずに開くと決めたことを、
// 相手を読む関数が伝えるための値である。読めなかったこと（開かない）とは区別する。
var errAgentOwnerNotChecked = errors.New("this platform opens the ssh-agent socket without checking its owner")

// newPlatformAgent は、SSH_AUTH_SOCK の指す Unix ソケットへ接続する。
//
// 変数を読むのは OpenSSH 自身がそう約束しているからである。ターミナルごとに
// 別の agent が立つ環境があり、どれに通信するかを決めているのはその変数だけである。
func newPlatformAgent(lookup func(string) (string, bool)) Agent {
	return Agent{
		Socket: func() string {
			if lookup == nil {
				return ""
			}
			socket, _ := lookup("SSH_AUTH_SOCK")
			return socket
		},
		Dial: func(ctx context.Context, address string) (net.Conn, error) {
			return dialAgentSocket(ctx, address, agentSocketOwner)
		},
	}
}

// dialAgentSocket は、agent の unix ソケットを開き、相手が鍵を渡してよい相手かを確かめてから返す。
// owner は、開いたソケットの相手の uid を読む。
//
// SSH_AUTH_SOCK のパスは、指していた agent が終わったあとも変数に残る。終わった `ssh -A` の
// セッションの /tmp/ssh-XXXX/agent.N は、同じマシンの別のユーザーが作り直して待ち受けられる。
// パスやファイルの持ち主ではなく、開いたソケットの相手をカーネルに尋ねる。パスを確かめて
// から開くまでの間に差し替えられても、開いた相手そのものは変わらない。
func dialAgentSocket(ctx context.Context, address string, owner func(*net.UnixConn) (int, error)) (net.Conn, error) {
	conn, err := (&net.Dialer{}).DialContext(ctx, "unix", address)
	if err != nil {
		return nil, err
	}
	uid, err := owner(conn.(*net.UnixConn))
	if errors.Is(err, errAgentOwnerNotChecked) {
		return conn, nil
	}
	if err != nil {
		_ = conn.Close()
		return nil, fmt.Errorf("read the owner of the ssh-agent socket: %w", err)
	}
	if !isTrustedAgentOwner(uid, os.Getuid()) {
		_ = conn.Close()
		return nil, fmt.Errorf("%w: uid %d", ErrUntrustedAgentOwner, uid)
	}
	return conn, nil
}

// isTrustedAgentOwner は、uid owner のプロセスが待ち受ける agent に鍵を渡してよいかを答える。
//
// このユーザー自身と root だけを認める。root は、もともとこのユーザーの鍵を読める。macOS の
// launchd が用意する agent のソケットは root が listen するので、root を断ると本物の agent まで断る。
// OpenSSH の ssh-agent が、つないできた相手について認める範囲と同じである。
func isTrustedAgentOwner(owner, currentUser int) bool {
	return owner == currentUser || owner == 0
}

// readSocketPeer は、開いたソケットの記述子を借りて、read で相手の uid を読む。
func readSocketPeer(conn *net.UnixConn, read func(fd int) (int, error)) (int, error) {
	raw, err := conn.SyscallConn()
	if err != nil {
		return 0, err
	}
	var uid int
	var readErr error
	if err := raw.Control(func(fd uintptr) { uid, readErr = read(int(fd)) }); err != nil {
		return 0, err
	}
	return uid, readErr
}
