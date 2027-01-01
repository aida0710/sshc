package keys

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/pem"
	"errors"
	"testing"

	"golang.org/x/crypto/ssh"
)

// newSecurityKeyPublic は、`ssh-keygen -t ed25519-sk` が作る公開鍵と同じ形の公開鍵を返す。
func newSecurityKeyPublic(t *testing.T) ssh.PublicKey {
	t.Helper()
	public, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := ssh.ParsePublicKey(ssh.Marshal(struct {
		Type        string
		Key         []byte
		Application string
	}{"sk-ssh-ed25519@openssh.com", public, "ssh:"}))
	if err != nil {
		t.Fatal(err)
	}
	return parsed
}

// unreadablePrivateKeyFile は、public を平文で持ち、秘密鍵の部分は x/crypto/ssh が読めない、
// 暗号化していない OpenSSH の形式のファイルを返す。
func unreadablePrivateKeyFile(public ssh.PublicKey) []byte {
	container := append([]byte(openSSHPrivateKeyMagic), ssh.Marshal(struct {
		Cipher, Derivation, DerivationOptions string
		Count                                 uint32
		Public, Private                       []byte
	}{"none", "none", "", 1, public.Marshal(), make([]byte, 64)})...)
	return pem.EncodeToMemory(&pem.Block{Type: "OPENSSH PRIVATE KEY", Bytes: container})
}

// パスフレーズなしで作ったセキュリティキーの鍵も、ほかの秘密鍵と同じように一覧に出て、隣の公開鍵と組になり、
// 権限の警告も付く。
func TestASecurityKeyWithoutAPassphraseIsListedAsAPrivateKey(t *testing.T) {
	t.Parallel()
	workspace := newTestWorkspace(t)
	public := newSecurityKeyPublic(t)
	writeFixture(t, workspace, "id_token", unreadablePrivateKeyFile(public), 0o600)
	writeFixture(t, workspace, "id_token.pub", ssh.MarshalAuthorizedKey(public), 0o644)
	writeFixture(t, workspace, "id_exposed", unreadablePrivateKeyFile(newSecurityKeyPublic(t)), 0o644)

	inventory, err := NewScanner(workspace).Scan()
	if err != nil {
		t.Fatalf("Scan error = %v", err)
	}
	key, found := inventory.Find(ItemID("id_token"))
	exposed, foundExposed := inventory.Find(ItemID("id_exposed"))
	if !found || !foundExposed {
		t.Fatalf("security keys missing from the inventory: %#v", inventory.Items)
	}
	if key.Kind != KindPrivateKey || key.Algorithm != AlgorithmEd25519SK || key.Encrypted {
		t.Errorf("item = %#v, want an unencrypted ed25519-sk private key", key)
	}
	if want := ssh.FingerprintSHA256(public); key.Fingerprint != want {
		t.Errorf("Fingerprint = %q, want %q", key.Fingerprint, want)
	}
	if group := inventory.Group(key); len(group) != 2 {
		t.Errorf("group = %#v, want the key and its public key", group)
	}
	assertPrivateKeyPermissionRisk(t, exposed, key)
}

func TestABrokenSoftwareKeyIsNotTakenForAPrivateKey(t *testing.T) {
	t.Parallel()
	_, publicLine, _ := newKeyPairFixture(t, "")
	public, _, _, _, err := ssh.ParseAuthorizedKey(publicLine)
	if err != nil {
		t.Fatal(err)
	}
	if material, err := InspectPrivateKey(unreadablePrivateKeyFile(public)); !errors.Is(err, ErrNotPrivateKey) {
		t.Fatalf("InspectPrivateKey = %#v, %v, want ErrNotPrivateKey", material, err)
	}
}
