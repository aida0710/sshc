package sshclient_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/sshclient"
)

// revokedFixtures は、ssh-keygen -k で作った KRL と、その材料の公開鍵の置き場所である。
// explicit は鍵そのもの、sha1 と sha256 はフィンガープリントで失効させてあり、kept は載っていない。
const revokedFixtures = "testdata/revokedhostkeys"

// targetRevoking は、RevokedHostKeys に revoked を書いた接続先 pelican を組み立てる。
func targetRevoking(t *testing.T, revoked string) sshclient.Target {
	t.Helper()
	entries := map[string][]string{"hostname": {"203.0.113.30"}, "port": {"22"}}
	if revoked != "" {
		entries["revokedhostkeys"] = []string{revoked}
	}
	target, err := sshclient.NewTarget("pelican", resolverFor(map[string]map[string][]string{"pelican": entries}), testFacts)
	if err != nil {
		t.Fatalf("NewTarget = %v", err)
	}
	target.KnownHosts = testKnownHosts
	return target
}

// readFixtureKey は、testdata の公開鍵のファイルを読む。
func readFixtureKey(t *testing.T, name string) ssh.PublicKey {
	t.Helper()
	contents, err := os.ReadFile(filepath.Join(revokedFixtures, name))
	if err != nil {
		t.Fatal(err)
	}
	key, _, _, _, err := ssh.ParseAuthorizedKey(contents)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

// 漏れたホスト鍵を RevokedHostKeys で失効させたら、known_hosts に同じ鍵の行が残っていても、
// その鍵を出す相手には接続しない。OpenSSH もこの鍵を断る。
func TestAHostKeyListedInRevokedHostKeysIsRefused(t *testing.T) {
	host := newHostKey(t)
	revoked := filepath.Join(t.TempDir(), "revoked_keys")
	list := "# leaked on the old pelican\n" + string(ssh.MarshalAuthorizedKey(host.PublicKey()))
	if err := os.WriteFile(revoked, []byte(list), 0o600); err != nil {
		t.Fatal(err)
	}
	recorder := hostKeysFor(knownHostsLine("203.0.113.30", host.PublicKey()))

	err := verify(recorder.HostKeys, targetRevoking(t, revoked), host.PublicKey(), recorder)
	if !errors.Is(err, sshclient.ErrHostKeyRevoked) {
		t.Fatalf("verify = %v, want ErrHostKeyRevoked", err)
	}
}

// 失効させていない鍵は、RevokedHostKeys が書かれていてもこれまでどおり受け入れる。
func TestAHostKeyNotListedInRevokedHostKeysConnects(t *testing.T) {
	host, leaked := newHostKey(t), newHostKey(t)
	revoked := filepath.Join(t.TempDir(), "revoked_keys")
	if err := os.WriteFile(revoked, ssh.MarshalAuthorizedKey(leaked.PublicKey()), 0o600); err != nil {
		t.Fatal(err)
	}
	recorder := hostKeysFor(knownHostsLine("203.0.113.30", host.PublicKey()))

	if err := verify(recorder.HostKeys, targetRevoking(t, revoked), host.PublicKey(), recorder); err != nil {
		t.Fatalf("verify = %v, want the known key accepted", err)
	}
}

// ssh-keygen -k が書く KRL は、鍵そのもの・SHA1・SHA256 のフィンガープリントのどれで失効させても断る。
func TestAHostKeyRevokedByAKeyRevocationListIsRefused(t *testing.T) {
	krl, err := filepath.Abs(filepath.Join(revokedFixtures, "revoked.krl"))
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"explicit.pub", "sha1.pub", "sha256.pub"} {
		key := readFixtureKey(t, name)
		recorder := hostKeysFor(knownHostsLine("203.0.113.30", key))

		if err := verify(recorder.HostKeys, targetRevoking(t, krl), key, recorder); !errors.Is(err, sshclient.ErrHostKeyRevoked) {
			t.Errorf("%s: verify = %v, want ErrHostKeyRevoked", name, err)
		}
	}

	kept := readFixtureKey(t, "kept.pub")
	recorder := hostKeysFor(knownHostsLine("203.0.113.30", kept))
	if err := verify(recorder.HostKeys, targetRevoking(t, krl), kept, recorder); err != nil {
		t.Fatalf("kept.pub: verify = %v, want a key the list does not name accepted", err)
	}
}

// 失効の一覧を読めないときは、どの鍵が失効しているか分からないので接続しない。OpenSSH も断る。
func TestAnUnreadableRevokedHostKeysFileRefusesTheConnection(t *testing.T) {
	host := newHostKey(t)
	recorder := hostKeysFor(knownHostsLine("203.0.113.30", host.PublicKey()))
	missing := filepath.Join(t.TempDir(), "no-such-list")

	err := verify(recorder.HostKeys, targetRevoking(t, missing), host.PublicKey(), recorder)
	if !errors.Is(err, sshclient.ErrRevokedHostKeysUnreadable) {
		t.Fatalf("verify = %v, want ErrRevokedHostKeysUnreadable", err)
	}
}

// RevokedHostKeys none は、失効の一覧を使わないという指定である。
func TestRevokedHostKeysNoneRevokesNothing(t *testing.T) {
	host := newHostKey(t)
	recorder := hostKeysFor(knownHostsLine("203.0.113.30", host.PublicKey()))

	if err := verify(recorder.HostKeys, targetRevoking(t, "none"), host.PublicKey(), recorder); err != nil {
		t.Fatalf("verify = %v, want the known key accepted", err)
	}
}
