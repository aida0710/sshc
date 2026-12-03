package sshclient_test

import (
	"context"
	"io"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/sshclient"
	"sshc/internal/terminal"
)

// identityAgentWritten は、設定に IdentityAgent written と書いた接続先 dunlin の指定を読む。
func identityAgentWritten(t *testing.T, written string) sshclient.IdentityAgent {
	t.Helper()
	target, err := sshclient.NewTarget("dunlin", resolverFor(map[string]map[string][]string{
		"dunlin": {"hostname": {"203.0.113.40"}, "identityagent": {written}},
	}), testFacts)
	if err != nil {
		t.Fatalf("NewTarget = %v", err)
	}
	return target.IdentityAgent
}

// IdentityAgent none の接続先には、agent の鍵を見せない。見せた公開鍵から、相手はユーザーを見分けられる。
func TestIdentityAgentNoneDoesNotOfferTheAgentsKeys(t *testing.T) {
	keyring, agentKey := agentKeyring(t)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{agentKey.PublicKey()}})
	auth := sshclient.Auth{Agent: pipeAgent{keyring: keyring}}

	target := targetWith(server)
	target.IdentityAgent = identityAgentWritten(t, "none")
	if err := connect(t, server, target, auth, &scriptedPrompter{}); err == nil {
		t.Fatal("IdentityAgent none still authenticated with the agent's key")
	}

	// 同じ agent は、IdentityAgent を書かなければ通る。上の失敗が「agent が壊れていた」ではなく
	// 「使わなかった」ことの証拠である。
	target.IdentityAgent = sshclient.IdentityAgent{}
	if err := connect(t, server, target, auth, &scriptedPrompter{}); err != nil {
		t.Fatalf("the agent's key did not connect: %v", err)
	}
}

// IdentityAgent にソケットのパスを書いた接続先は、既定の agent ではなく、そのソケットの agent の鍵で認証する。
func TestIdentityAgentPathAuthenticatesWithTheNamedAgent(t *testing.T) {
	defaultKeyring, _ := agentKeyring(t)
	socket, namedKey := runTestAgent(t, t.TempDir())
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{namedKey.PublicKey()}})
	auth := sshclient.Auth{
		Agent:   pipeAgent{keyring: defaultKeyring},
		AgentAt: unixSocketAgent,
	}

	target := targetWith(server)
	target.IdentityAgent = identityAgentWritten(t, socket)
	if err := connect(t, server, target, auth, &scriptedPrompter{}); err != nil {
		t.Fatalf("the named agent's key did not connect: %v", err)
	}
}

// IdentityAgent none の接続先には、ForwardAgent yes でも agent を貸さない。OpenSSH も貸す agent が無くなる。
func TestIdentityAgentNoneDoesNotForwardTheAgent(t *testing.T) {
	keyring, _ := agentKeyring(t)
	path, contents, public := keyPair(t)
	server := newTestServer(t, serverOptions{
		AcceptKeys: []ssh.PublicKey{public},
		OnShell: func(channel ssh.Channel) {
			_, _ = io.WriteString(channel, "ready\r\n")
			_, _ = io.Copy(io.Discard, channel)
		},
	})
	auth := sshclient.Auth{
		ReadFile: func(string) ([]byte, error) { return contents, nil },
		Agent:    pipeAgent{keyring: keyring},
	}
	target := targetWith(server, path)
	target.AgentForward = true
	target.IdentityAgent = identityAgentWritten(t, "none")

	process, err := dialerFor(t, server, auth).Open(context.Background(), target, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = process.Close() }()
	readUntil(t, process, "ready")

	forwards := process.(terminal.Forwarder).Forwards()
	if len(forwards) != 1 || forwards[0].Problem != terminal.ForwardProblemAgentUnreachable {
		t.Fatalf("forwards = %#v, want the agent not lent", forwards)
	}
}
