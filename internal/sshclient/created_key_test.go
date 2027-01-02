package sshclient_test

import (
	"context"
	"crypto/rand"
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/configresolver"
	"sshc/internal/keys"
	"sshc/internal/sshclient"
	"sshc/internal/storage"
)

// 鍵の作成の既定で作った鍵は、そのまま接続の認証に使える。鍵の作成と接続は別のパッケージなので、作成が
// ~/.ssh に書いたファイルを、接続が読んで署名するところまでを通す。
func TestAKeyCreatedWithTheDefaultVariantAuthenticates(t *testing.T) {
	for name, passphrase := range map[string]string{"without a passphrase": "", "with a passphrase": "correct horse"} {
		t.Run(name, func(t *testing.T) {
			path, public := createKeyWithTheDefaultVariant(t, passphrase)
			if public.Type() != ssh.KeyAlgoECDSA384 {
				t.Errorf("the created key is %s, want %s", public.Type(), ssh.KeyAlgoECDSA384)
			}
			server := newTestServer(t, serverOptions{AcceptKeys: []ssh.PublicKey{public}})
			auth := sshclient.Auth{Stored: func(asked string) (string, bool) { return passphrase, asked == path }}

			if err := connect(t, server, targetWith(server, path), auth, &scriptedPrompter{}); err != nil {
				t.Fatalf("connect = %v", err)
			}
		})
	}
}

// createKeyWithTheDefaultVariant は、画面で種類を選ばずに作成したときと同じ鍵を作り、秘密鍵のパスと公開鍵を返す。
func createKeyWithTheDefaultVariant(t *testing.T, passphrase string) (string, ssh.PublicKey) {
	t.Helper()
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	service := keys.NewService(keys.ServiceOptions{
		Workspace: workspace, Transactions: storage.NewManager(workspace, time.Now, rand.Reader),
		Resolver: configresolver.ForWorkspace(workspace), Now: time.Now, Random: rand.Reader,
	})
	variant := service.Algorithms(context.Background()).Variants[0]
	created, err := service.Generate(keys.GenerateRequest{
		Algorithm: variant.Algorithm, Bits: variant.Bits, FileName: "id_created",
		Passphrase: []byte(passphrase), Unencrypted: passphrase == "",
	})
	if err != nil {
		t.Fatal(err)
	}
	line, err := os.ReadFile(filepath.Join(workspace.Root(), filepath.FromSlash(created.PublicRelativePath)))
	if err != nil {
		t.Fatal(err)
	}
	public, _, _, _, err := ssh.ParseAuthorizedKey(line)
	if err != nil {
		t.Fatal(err)
	}
	return filepath.Join(workspace.Root(), filepath.FromSlash(created.RelativePath)), public
}
