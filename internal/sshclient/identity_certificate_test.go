package sshclient_test

import (
	"crypto/rand"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"sshc/internal/keys"
	"sshc/internal/sshclient"
)

// writeCertificateBeside は、`ssh-keygen -s` と同じく、鍵の隣に <鍵>-cert.pub を書き、その証明書を返す。
func writeCertificateBeside(t *testing.T, path string, certified ssh.PublicKey) *ssh.Certificate {
	t.Helper()
	certificate := &ssh.Certificate{
		Key: certified, CertType: ssh.UserCert, ValidPrincipals: []string{"ops"},
		ValidBefore: uint64(time.Now().Add(time.Hour).Unix()),
	}
	if err := certificate.SignCert(rand.Reader, newHostKey(t)); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path+"-cert.pub", ssh.MarshalAuthorizedKey(certificate), 0o600); err != nil {
		t.Fatal(err)
	}
	return certificate
}

// 証明書だけを受け付けるサーバーに断られたとき、証明書を使わなかったと言わないと、期限や登録を調べることになる。
func TestARejectionSaysThatTheCertificateBesideTheKeyWasNotUsed(t *testing.T) {
	home := t.TempDir()
	path, key := writeKey(t, home, "id_work", nil)
	certificate := writeCertificateBeside(t, path, key.PublicKey())
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{certificate}})

	got := runSentence(t, dialerFor(t, server, sshclient.Auth{Home: home}), targetWith(server, path))

	want := "認証に失敗しました。サーバーが受け付ける方式：publickey。" +
		"証明書 ~/id_work-cert.pub は使用していません。ssh-addで秘密鍵をssh-agentに追加すると、証明書も使用できます。"
	if got != want {
		t.Errorf("sentence = %q, want %q", got, want)
	}
}

func TestTheAgentsCertificateForAListedKeyIsOfferedWithIdentitiesOnly(t *testing.T) {
	path, key := writeKey(t, t.TempDir(), "id_work", nil)
	certificate := writeCertificateBeside(t, path, key.PublicKey())
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	private, err := keys.DecodePrivateKey(contents, nil)
	if err != nil {
		t.Fatal(err)
	}
	keyring := agent.NewKeyring()
	for _, added := range []agent.AddedKey{{PrivateKey: private}, {PrivateKey: private, Certificate: certificate}} {
		if err := keyring.Add(added); err != nil {
			t.Fatal(err)
		}
	}
	offered := &offeredKeys{}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{certificate}, OnOfferedKey: offered.note})
	target := targetWith(server, path)
	target.IdentitiesOnly = true

	if err := connect(t, server, target, sshclient.Auth{Agent: pipeAgent{keyring: keyring}}, nil); err != nil {
		t.Errorf("connect = %v, want the certificate the agent holds accepted", err)
	}
	if want := []string{ssh.FingerprintSHA256(key.PublicKey()), ssh.FingerprintSHA256(certificate)}; !slices.Equal(offered.inOrder(), want) {
		t.Errorf("offered = %v, want %v", offered.inOrder(), want)
	}
}

// 使えた証明書や、証明書でないファイルのことは言わない。
func TestOnlyAnUnusedUserCertificateIsMentioned(t *testing.T) {
	home := t.TempDir()
	path, _ := writeKey(t, home, "id_work", nil)
	if err := os.WriteFile(filepath.Join(home, "id_work-cert.pub"), []byte("not a certificate\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{newHostKey(t).PublicKey()}})

	got := runSentence(t, dialerFor(t, server, sshclient.Auth{Home: home}), targetWith(server, path))

	if want := "認証に失敗しました。サーバーが受け付ける方式：publickey"; got != want {
		t.Errorf("sentence = %q, want %q", got, want)
	}
}
