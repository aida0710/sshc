package application

import (
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/sshclient"
)

// ~/.ssh/config に書いた RevokedHostKeys、HashKnownHosts、IdentityAgent は、設定の解決を通って接続の値に届く。
// 引用した空白入りのパスも 1 つの値のまま届く。
func TestHostKeyAndAgentKeywordsReachTheConnection(t *testing.T) {
	service, workspace := newTestService(t)
	home := workspace.Home()
	config := "Host pelican\n" +
		"  HostName 192.0.2.20\n" +
		"  RevokedHostKeys ~/.ssh/revoked_keys\n" +
		"  HashKnownHosts yes\n" +
		"  IdentityAgent \"~/agent dir/agent.sock\"\n"
	if err := os.WriteFile(filepath.Join(workspace.Root(), "config"), []byte(config), 0o600); err != nil {
		t.Fatal(err)
	}

	target, err := sshclient.NewTarget("pelican", service.ResolveConnection, LocalFactsFor(home))
	if err != nil {
		t.Fatalf("NewTarget = %v", err)
	}
	if want := filepath.Join(home, ".ssh", "revoked_keys"); target.RevokedHostKeys.Path != want {
		t.Errorf("RevokedHostKeys = %#v, want %s", target.RevokedHostKeys, want)
	}
	if !target.HashKnownHosts {
		t.Error("HashKnownHosts yes did not reach the connection")
	}
	if want := filepath.Join(home, "agent dir", "agent.sock"); target.IdentityAgent.Address != want {
		t.Errorf("IdentityAgent = %#v, want %s", target.IdentityAgent, want)
	}
}
