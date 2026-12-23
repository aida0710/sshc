package sshclient_test

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/pem"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"sshc/internal/sshclient"
)

const (
	securityKeyType        = "sk-ssh-ed25519@openssh.com"
	securityKeyApplication = "ssh:"
	// userPresent は、セキュリティキーに触れたことを表す FIDO2 の印である。
	userPresent = 0x01
)

// securityKey は、セキュリティキーの中の鍵を、ソフトウェアで真似る。
type securityKey struct {
	private ed25519.PrivateKey
	public  ssh.PublicKey
}

func newSecurityKey(t *testing.T) securityKey {
	t.Helper()
	public, private, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := ssh.ParsePublicKey(ssh.Marshal(struct {
		Type        string
		Key         []byte
		Application string
	}{securityKeyType, public, securityKeyApplication}))
	if err != nil {
		t.Fatal(err)
	}
	return securityKey{private: private, public: parsed}
}

// writeFile は、`ssh-keygen -t ed25519-sk` と同じ形の秘密鍵のファイルを書く。鍵の本体は入っていない。
func (key securityKey) writeFile(t *testing.T, path string) {
	t.Helper()
	container := append([]byte("openssh-key-v1\x00"), ssh.Marshal(struct {
		Cipher, Derivation, DerivationOptions string
		Count                                 uint32
		Public, Private                       []byte
	}{"none", "none", "", 1, key.public.Marshal(), make([]byte, 64)})...)
	encoded := pem.EncodeToMemory(&pem.Block{Type: "OPENSSH PRIVATE KEY", Bytes: container})
	if err := os.WriteFile(path, encoded, 0o600); err != nil {
		t.Fatal(err)
	}
}

// securityKeyAgent は、セキュリティキーの鍵を持つ ssh-agent である。
type securityKeyAgent struct {
	agent.ExtendedAgent
	key securityKey
}

func (a securityKeyAgent) List() ([]*agent.Key, error) {
	return []*agent.Key{{Format: a.key.public.Type(), Blob: a.key.public.Marshal(), Comment: "fixture"}}, nil
}

func (a securityKeyAgent) SignWithFlags(key ssh.PublicKey, data []byte, _ agent.SignatureFlags) (*ssh.Signature, error) {
	return a.Sign(key, data)
}

func (a securityKeyAgent) Sign(_ ssh.PublicKey, data []byte) (*ssh.Signature, error) {
	application, message := sha256.Sum256([]byte(securityKeyApplication)), sha256.Sum256(data)
	touchAndCounter := []byte{userPresent, 0, 0, 0, 1}
	return &ssh.Signature{
		Format: securityKeyType,
		Blob:   ed25519.Sign(a.key.private, slices.Concat(application[:], touchAndCounter, message[:])),
		Rest:   touchAndCounter,
	}, nil
}

// 秘密鍵のファイルを指定したのに「鍵のファイルとして読み込めません」と出すと、壊れたファイルを探すことになる。
func TestASecurityKeyFileSaysToAddTheKeyToTheAgent(t *testing.T) {
	home := t.TempDir()
	key := newSecurityKey(t)
	key.writeFile(t, filepath.Join(home, "id_token"))
	if err := os.WriteFile(filepath.Join(home, "id_other.pub"), ssh.MarshalAuthorizedKey(key.public), 0o600); err != nil {
		t.Fatal(err)
	}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{key.public}})

	for name, path := range map[string]string{"~/id_token": "id_token", "~/id_other.pub": "id_other.pub"} {
		t.Run(path, func(t *testing.T) {
			got := runSentence(t, dialerFor(t, server, sshclient.Auth{Home: home}), targetWith(server, filepath.Join(home, path)))

			if want := name + " はセキュリティキーの鍵です。ssh-addでssh-agentに追加すると使用できます。"; got != want {
				t.Errorf("sentence = %q, want %q", got, want)
			}
		})
	}
}

func TestASecurityKeyTheAgentHoldsAuthenticates(t *testing.T) {
	key := newSecurityKey(t)
	path := filepath.Join(t.TempDir(), "id_token")
	key.writeFile(t, path)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{key.public}})
	holder := securityKeyAgent{agent.NewKeyring().(agent.ExtendedAgent), key}
	target := targetWith(server, path)
	target.IdentitiesOnly = true

	err := connect(t, server, target, sshclient.Auth{Agent: pipeAgent{keyring: holder}}, nil)

	if err != nil {
		t.Errorf("connect = %v, want the agent to sign with the security key", err)
	}
}
