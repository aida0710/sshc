//go:build unix

package keys

import (
	"context"
	"crypto/rand"
	"errors"
	"net"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/crypto/ssh/agent"

	"sshc/internal/platform"
)

// listenAgent は、プロセス内の ssh-agent を unix ソケットで待ち受けさせ、そのパスと鍵の入れ物を返す。
//
// t.TempDir() は使わない。テスト名を含むパスは、macOS で unix ソケットのパスの上限を超える。
func listenAgent(t *testing.T) (string, agent.Agent) {
	t.Helper()
	keyring := agent.NewKeyring()
	directory, err := os.MkdirTemp("", "sshc-agent-owner")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.RemoveAll(directory) })
	socket := filepath.Join(directory, "s")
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
			go func() { _ = agent.ServeAgent(keyring, conn) }()
		}
	}()
	return socket, keyring
}

// agentServedBy は、ソケットの相手を owner の uid と読む agent を組み立てる。
//
// 別の OS ユーザーのプロセスはテストの中で作れないので、相手の uid を読む所だけを差し替える。
func agentServedBy(socket string, owner int) Agent {
	return Agent{
		Socket: func() string { return socket },
		Dial: func(ctx context.Context, address string) (net.Conn, error) {
			return dialAgentSocket(ctx, address, func(*net.UnixConn) (int, error) { return owner, nil })
		},
	}
}

// 終わった `ssh -A` のセッションが残した SSH_AUTH_SOCK のパスは、同じマシンの別のユーザーが
// 作り直して待ち受けられる。そこへ Keys 画面の登録が復号済みの鍵を送ってはならない。
func TestAgentDoesNotHandAKeyToASocketServedByAnotherUser(t *testing.T) {
	t.Parallel()
	socket, keyring := listenAgent(t)
	anotherUser := os.Getuid() + 1
	if anotherUser == 0 {
		anotherUser = 1
	}
	key, err := GeneratePrivateKey(AlgorithmEd25519, 0, rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	private, err := EncodePrivateKey(key, "mirage@sshc", []byte("correct horse"))
	if err != nil {
		t.Fatal(err)
	}

	err = agentServedBy(socket, anotherUser).Add(context.Background(), platform.AgentAddRequest{
		PrivateKey: private, Passphrase: []byte("correct horse"),
	})

	if !errors.Is(err, platform.ErrAgentUnavailable) || !errors.Is(err, ErrUntrustedAgentOwner) {
		t.Fatalf("Add = %v, want ErrAgentUnavailable and ErrUntrustedAgentOwner", err)
	}
	if loaded, _ := keyring.List(); len(loaded) != 0 {
		t.Fatalf("the decrypted key reached an agent served by uid %d", anotherUser)
	}
}

// 公開鍵認証と agent 転送も同じ Dial を通るので、別のユーザーの agent には署名を頼まない。
func TestAgentDoesNotConnectToASocketServedByAnotherUser(t *testing.T) {
	t.Parallel()
	socket, _ := listenAgent(t)

	conn, err := agentServedBy(socket, os.Getuid()+1).Connect(context.Background())
	if err == nil {
		_ = conn.Close()
	}
	if !errors.Is(err, ErrUntrustedAgentOwner) {
		t.Fatalf("Connect = %v, want ErrUntrustedAgentOwner", err)
	}
}

// 自分の agent と、root が listen したソケット（macOS の launchd が用意する agent のソケットなど）は開く。
// root は、もともとこのユーザーの鍵を読める。
func TestAgentOpensASocketServedByThisUserOrRoot(t *testing.T) {
	t.Parallel()
	socket, _ := listenAgent(t)

	for _, owner := range []int{os.Getuid(), 0} {
		if !agentServedBy(socket, owner).Available(context.Background()) {
			t.Errorf("the agent served by uid %d was reported unavailable", owner)
		}
	}
}

// 相手を確かめないと決めた OS（OpenBSD）では、OpenSSH の ssh と同じく相手を読まずに agent を開く。
// 断ると、ssh -A で転送された agent を含め、その OS の sshc から agent を使えなくなる。
func TestAgentOpensASocketWhereThePlatformDoesNotCheckTheOwner(t *testing.T) {
	t.Parallel()
	socket, _ := listenAgent(t)

	if !agentWhoseOwnerReads(socket, errAgentOwnerNotChecked).Available(context.Background()) {
		t.Fatal("the agent was reported unavailable on a platform that does not check the owner")
	}
}

// 相手を確かめると決めた OS で相手を読めなかったときは、確かめられない相手に鍵を渡さない。
func TestAgentDoesNotOpenASocketWhoseOwnerCannotBeRead(t *testing.T) {
	t.Parallel()
	socket, _ := listenAgent(t)

	if agentWhoseOwnerReads(socket, errors.New("the peer credentials were not returned")).Available(context.Background()) {
		t.Fatal("the agent whose owner could not be read was reported available")
	}
}

// agentWhoseOwnerReads は、ソケットの相手を読むと readErr を返す agent を組み立てる。
func agentWhoseOwnerReads(socket string, readErr error) Agent {
	return Agent{
		Socket: func() string { return socket },
		Dial: func(ctx context.Context, address string) (net.Conn, error) {
			return dialAgentSocket(ctx, address, func(*net.UnixConn) (int, error) { return 0, readErr })
		},
	}
}
