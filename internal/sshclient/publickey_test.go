package sshclient_test

import (
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"golang.org/x/crypto/ssh"
	"golang.org/x/crypto/ssh/agent"

	"sshc/internal/keys"
	"sshc/internal/sshclient"
)

// offeredKeys は、サーバーへ届いた公開鍵を届いた順に覚える。同じ鍵の問い合わせと署名は、続けて届くので1回に数える。
type offeredKeys struct {
	mutex   sync.Mutex
	offered []string
}

func (o *offeredKeys) note(key ssh.PublicKey) {
	o.mutex.Lock()
	defer o.mutex.Unlock()
	o.offered = append(o.offered, ssh.FingerprintSHA256(key))
}

func (o *offeredKeys) inOrder() []string {
	o.mutex.Lock()
	defer o.mutex.Unlock()
	return slices.Compact(slices.Clone(o.offered))
}

func fingerprints(signers ...ssh.Signer) []string {
	listed := make([]string, 0, len(signers))
	for _, signer := range signers {
		listed = append(listed, ssh.FingerprintSHA256(signer.PublicKey()))
	}
	return listed
}

// writePublicHalf は、signer の公開鍵をファイルに書く。
func writePublicHalf(t *testing.T, path string, signer ssh.Signer) {
	t.Helper()
	if err := os.WriteFile(path, ssh.MarshalAuthorizedKey(signer.PublicKey()), 0o600); err != nil {
		t.Fatal(err)
	}
}

// agentHolding は、鍵のファイルを読み込んだ agent である。鍵は渡した順に並ぶ。
func agentHolding(t *testing.T, passphrase string, paths ...string) sshclient.AgentConnector {
	t.Helper()
	keyring := agent.NewKeyring()
	for _, path := range paths {
		contents, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		private, err := keys.DecodePrivateKey(contents, nil)
		if errors.Is(err, keys.ErrPassphraseRequired) {
			private, err = keys.DecodePrivateKey(contents, []byte(passphrase))
		}
		if err != nil {
			t.Fatal(err)
		}
		if err := keyring.Add(agent.AddedKey{PrivateKey: private}); err != nil {
			t.Fatal(err)
		}
	}
	return pipeAgent{keyring: keyring}
}

// パスワードマネージャーやセキュリティキーの鍵は、公開鍵だけをファイルに置き、IdentityFile と IdentitiesOnly yes で指定する。
func TestAPublicKeyFileSelectsTheKeyTheAgentHolds(t *testing.T) {
	directory := t.TempDir()
	unlisted, unlistedKey := writeKey(t, directory, "unlisted", nil)
	listed, listedKey := writeKey(t, directory, "listed", nil)
	writePublicHalf(t, filepath.Join(directory, "listed.pub"), listedKey)
	holding := agentHolding(t, "", unlisted, listed)
	offered := &offeredKeys{}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{unlistedKey.PublicKey(), listedKey.PublicKey()}, OnOfferedKey: offered.note})
	target := targetWith(server, filepath.Join(directory, "listed.pub"))
	target.IdentitiesOnly = true

	if err := connect(t, server, target, sshclient.Auth{Agent: holding}, &scriptedPrompter{}); err != nil {
		t.Fatalf("connect = %v", err)
	}
	if got, want := offered.inOrder(), fingerprints(listedKey); !slices.Equal(got, want) {
		t.Errorf("offered = %v, want only the listed key %v", got, want)
	}
}

func TestIdentitiesOnlyNeverOffersAnAgentKeyThatIsNotListed(t *testing.T) {
	directory := t.TempDir()
	unlisted, unlistedKey := writeKey(t, directory, "unlisted", nil)
	listed, listedKey := writeKey(t, directory, "listed", nil)
	offered := &offeredKeys{}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{unlistedKey.PublicKey()}, OnOfferedKey: offered.note})
	target := targetWith(server, listed)
	target.IdentitiesOnly = true

	err := connect(t, server, target, sshclient.Auth{Agent: agentHolding(t, "", unlisted)}, &scriptedPrompter{})
	if err == nil {
		t.Fatal("IdentitiesOnly still used an agent key that is not listed")
	}
	if got, want := offered.inOrder(), fingerprints(listedKey); !slices.Equal(got, want) {
		t.Errorf("offered = %v, want only the listed key %v", got, want)
	}
}

// ssh-agent に入れた鍵は、パスフレーズを打たずに使うために入れてある。
func TestAnEncryptedIdentityTheAgentHoldsIsNotUnlocked(t *testing.T) {
	path, signer := writeKey(t, t.TempDir(), "id_ed25519", []byte("correct horse"))
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{signer.PublicKey()}})
	for _, identitiesOnly := range []bool{true, false} {
		prompt := &scriptedPrompter{}
		target := targetWith(server, path)
		target.IdentitiesOnly = identitiesOnly

		err := connect(t, server, target, sshclient.Auth{Agent: agentHolding(t, "correct horse", path)}, prompt)
		if err != nil {
			t.Errorf("IdentitiesOnly %t: connect = %v", identitiesOnly, err)
		}
		if len(prompt.asked) != 0 {
			t.Errorf("IdentitiesOnly %t: a key the agent holds still asked: %q", identitiesOnly, prompt.asked)
		}
	}
}

// 設定に書いた鍵は、ssh-agent のほかの鍵より先に見せる。サーバーは断った鍵を数え、上限で接続を切る。
func TestListedKeysAreOfferedOnceInTheirOrderBeforeTheOtherAgentKeys(t *testing.T) {
	directory := t.TempDir()
	first, firstKey := writeKey(t, directory, "agent_first", nil)
	second, secondKey := writeKey(t, directory, "agent_second", nil)
	third, thirdKey := writeKey(t, directory, "agent_third", nil)
	onDisk, onDiskKey := writeKey(t, directory, "on_disk", nil)
	offered := &offeredKeys{}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{newHostKey(t).PublicKey()}, OnOfferedKey: offered.note})
	target := targetWith(server, third, onDisk, first)

	err := connect(t, server, target, sshclient.Auth{Agent: agentHolding(t, "", first, second, third)}, &scriptedPrompter{})
	if err == nil {
		t.Fatal("a server that accepts none of the keys still connected")
	}
	if got, want := offered.inOrder(), fingerprints(thirdKey, onDiskKey, firstKey, secondKey); !slices.Equal(got, want) {
		t.Errorf("offered = %v, want %v", got, want)
	}
}

func TestTheListedKeyIsOfferedBeforeTheServerGivesUpOnAnAgentWithManyKeys(t *testing.T) {
	const keysInAgent = 6
	directory := t.TempDir()
	paths := make([]string, 0, keysInAgent)
	var lastAgentKey ssh.Signer
	for index := range keysInAgent {
		path, signer := writeKey(t, directory, "agent_"+string(rune('a'+index)), nil)
		paths, lastAgentKey = append(paths, path), signer
	}
	heldByAgent := filepath.Join(directory, "held_by_agent.pub")
	writePublicHalf(t, heldByAgent, lastAgentKey)
	onDisk, onDiskKey := writeKey(t, directory, "on_disk", nil)

	for name, listed := range map[string]struct {
		path string
		key  ssh.Signer
	}{
		"the agent holds the listed key": {path: heldByAgent, key: lastAgentKey},
		"only the file holds it":         {path: onDisk, key: onDiskKey},
	} {
		t.Run(name, func(t *testing.T) {
			server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{listed.key.PublicKey()}, MaxAuthTries: 2})
			err := connect(t, server, targetWith(server, listed.path), sshclient.Auth{Agent: agentHolding(t, "", paths...)}, &scriptedPrompter{})
			if err != nil {
				t.Fatalf("connect = %v", err)
			}
		})
	}
}

func TestOnlyTheKeyTheServerAcceptsIsUnlocked(t *testing.T) {
	directory := t.TempDir()
	refused, _ := writeKey(t, directory, "refused", []byte("first passphrase"))
	accepted, acceptedKey := writeKey(t, directory, "accepted", []byte("second passphrase"))
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{acceptedKey.PublicKey()}})
	prompt := &scriptedPrompter{answers: []string{"second passphrase"}}

	if err := connect(t, server, targetWith(server, refused, accepted), sshclient.Auth{}, prompt); err != nil {
		t.Fatalf("connect = %v; asked %q", err, prompt.asked)
	}
	if len(prompt.secretly) != 1 || !strings.Contains(prompt.secretly[0], accepted) {
		t.Errorf("asked = %q, want only the passphrase of the accepted key", prompt.secretly)
	}
}

// 尋ねない接続では、開けない鍵をサーバーに見せても、サーバーが数える失敗の回数を使うだけである。
func TestANonInteractiveConnectionDoesNotOfferAKeyItCannotUnlock(t *testing.T) {
	directory := t.TempDir()
	locked, _ := writeKey(t, directory, "locked", []byte("correct horse"))
	saved, savedKey := writeKey(t, directory, "saved", []byte("saved passphrase"))
	offered := &offeredKeys{}
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{savedKey.PublicKey()}, OnOfferedKey: offered.note})
	auth := sshclient.Auth{Stored: func(path string) (string, bool) { return "saved passphrase", path == saved }}

	if err := connect(t, server, targetWith(server, locked, saved), auth, nil); err != nil {
		t.Fatalf("connect = %v", err)
	}
	if got, want := offered.inOrder(), fingerprints(savedKey); !slices.Equal(got, want) {
		t.Errorf("offered = %v, want only the key with a saved passphrase %v", got, want)
	}
}

// 1本目を開けなくても、受け付けられる鍵が残っていれば続ける。何も打たずに Enter を押すのは、その鍵を飛ばす操作である。
func TestAKeyThatIsNotUnlockedLetsTheNextOneBeTried(t *testing.T) {
	for name, answers := range map[string][]string{
		"wrong three times": {"no", "still no", "nope", "second passphrase"},
		"skipped":           {"", "second passphrase"},
	} {
		t.Run(name, func(t *testing.T) {
			directory := t.TempDir()
			first, firstKey := writeKey(t, directory, "first", []byte("first passphrase"))
			second, secondKey := writeKey(t, directory, "second", []byte("second passphrase"))
			server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{firstKey.PublicKey(), secondKey.PublicKey()}})
			prompt := &scriptedPrompter{answers: answers}

			if err := connect(t, server, targetWith(server, first, second), sshclient.Auth{}, prompt); err != nil {
				t.Fatalf("connect = %v; asked %q", err, prompt.asked)
			}
			if len(prompt.answers) != 0 {
				t.Errorf("unused answers = %q", prompt.answers)
			}
		})
	}
}

// x/crypto/ssh は、一度失敗した方式を選び直さない。署名しなかった鍵があったあとの2本目は、こちらから渡さないと試されない。
func TestAServerThatRequiresTwoKeysGetsBothEvenAfterOneIsSkipped(t *testing.T) {
	directory := t.TempDir()
	skipped, skippedKey := writeKey(t, directory, "skipped", []byte("never typed"))
	first, firstKey := writeKey(t, directory, "first", nil)
	second, secondKey := writeKey(t, directory, "second", nil)
	for name, identities := range map[string][]string{
		"no key skipped":  {first, second},
		"one key skipped": {skipped, first, second},
	} {
		t.Run(name, func(t *testing.T) {
			server := newTestServer(t, serverOptions{
				AcceptKeys:       []ssh.PublicKey{skippedKey.PublicKey(), firstKey.PublicKey(), secondKey.PublicKey()},
				RequiredKeyCount: 2,
			})
			prompt := &scriptedPrompter{answers: []string{""}}
			if err := connect(t, server, targetWith(server, identities...), sshclient.Auth{}, prompt); err != nil {
				t.Fatalf("connect = %v; asked %q", err, prompt.asked)
			}
		})
	}
}

// writeEncryptedPEM は、パスフレーズなしでは公開鍵が分からない古い PEM の鍵を書く。
func writeEncryptedPEM(t *testing.T, path, passphrase string) ssh.Signer {
	t.Helper()
	private, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	//lint:ignore SA1019 ssh-keygen -m PEM がいまも書く形式なので、読めることを確かめる。
	block, err := x509.EncryptPEMBlock(rand.Reader, "RSA PRIVATE KEY", x509.MarshalPKCS1PrivateKey(private), []byte(passphrase), x509.PEMCipherAES128)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, pem.EncodeToMemory(block), 0o600); err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	return signer
}

func TestAKeyThatHidesItsPublicHalfIsUnlockedOnlyWhenItsTurnComes(t *testing.T) {
	directory := t.TempDir()
	hidden := filepath.Join(directory, "hidden")
	hiddenKey := writeEncryptedPEM(t, hidden, "correct horse")
	plain, plainKey := writeKey(t, directory, "plain", nil)
	refused, _ := writeKey(t, directory, "refused", nil)

	t.Run("an earlier key is accepted", func(t *testing.T) {
		server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{plainKey.PublicKey()}})
		prompt := &scriptedPrompter{answers: []string{"correct horse"}}
		if err := connect(t, server, targetWith(server, plain, hidden), sshclient.Auth{}, prompt); err != nil {
			t.Fatalf("connect = %v", err)
		}
		if len(prompt.asked) != 0 {
			t.Errorf("asked = %q, want no question for a key that was not needed", prompt.asked)
		}
	})
	t.Run("no earlier key is accepted", func(t *testing.T) {
		server := newTestServer(t, serverOptions{
			AcceptKeys:          []ssh.PublicKey{hiddenKey.PublicKey()},
			SignatureAlgorithms: []string{ssh.KeyAlgoRSASHA512, ssh.KeyAlgoED25519},
		})
		prompt := &scriptedPrompter{answers: []string{"correct horse"}}
		if err := connect(t, server, targetWith(server, refused, hidden), sshclient.Auth{}, prompt); err != nil {
			t.Fatalf("connect = %v", err)
		}
	})
	t.Run("the public half beside it is refused", func(t *testing.T) {
		writePublicHalf(t, hidden+".pub", hiddenKey)
		server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{plainKey.PublicKey()}})
		prompt := &scriptedPrompter{answers: []string{"correct horse"}}
		if err := connect(t, server, targetWith(server, hidden, plain), sshclient.Auth{}, prompt); err != nil {
			t.Fatalf("connect = %v", err)
		}
		if len(prompt.asked) != 0 {
			t.Errorf("asked = %q, want no question for a key the server refuses", prompt.asked)
		}
	})
}

// refusingAgent は、鍵の一覧は返すが署名は断る agent である。確認の画面で断ったときや、ロック中の
// パスワードマネージャーがこの形になる。
type refusingAgent struct{ agent.Agent }

func (refusingAgent) Sign(ssh.PublicKey, []byte) (*ssh.Signature, error) {
	return nil, errors.New("the user declined")
}

func (a refusingAgent) SignWithFlags(key ssh.PublicKey, data []byte, _ agent.SignatureFlags) (*ssh.Signature, error) {
	return a.Sign(key, data)
}

func (refusingAgent) Extension(string, []byte) ([]byte, error) {
	return nil, agent.ErrExtensionUnsupported
}

func TestAnAgentThatRefusesToSignLetsTheNextKeyBeTried(t *testing.T) {
	keyring, agentKey := agentKeyring(t)
	path, onDiskKey := writeKey(t, t.TempDir(), "on_disk", nil)
	server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{agentKey.PublicKey(), onDiskKey.PublicKey()}})

	auth := sshclient.Auth{Agent: pipeAgent{keyring: refusingAgent{keyring}}}
	if err := connect(t, server, targetWith(server, path), auth, &scriptedPrompter{}); err != nil {
		t.Fatalf("connect = %v", err)
	}
}
