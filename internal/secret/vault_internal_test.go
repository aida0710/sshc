package secret

import (
	"errors"
	"slices"
	"testing"
)

// nameWithBidirectionalControl は、双方向制御文字（U+202E）のある名前である。画面では後ろの字が逆の順に並ぶ。
const nameWithBidirectionalControl = "office\u202evms"

func TestDedicatedKeyPassphraseCloneIsIsolated(t *testing.T) {
	vault, err := Create("correct horse battery staple")
	if err != nil {
		t.Fatal(err)
	}
	if err := vault.SetDedicatedKeyPassphrase("keys/id_a", "original"); err != nil {
		t.Fatal(err)
	}

	cloned := vault.clone()
	if err := cloned.SetDedicatedKeyPassphrase("keys/id_a", "changed"); err != nil {
		t.Fatal(err)
	}
	if err := cloned.SetDedicatedKeyPassphrase("keys/id_b", "new"); err != nil {
		t.Fatal(err)
	}

	if got, _ := vault.SecretFor(KindKeyPassphrase, "keys/id_a"); got != "original" {
		t.Fatalf("live value changed through clone: %q", got)
	}
	if _, ok := vault.SecretFor(KindKeyPassphrase, "keys/id_b"); ok {
		t.Fatal("live vault gained a clone-only subject")
	}
}

func TestACredentialNamedWithABidirectionalControlIsRefused(t *testing.T) {
	vault, err := Create("correct horse battery staple")
	if err != nil {
		t.Fatal(err)
	}
	if err := vault.Set(KindPassword, "office vms", "hunter2"); err != nil {
		t.Fatal(err)
	}

	for _, kind := range []Kind{KindPassword, KindKeyPassphrase, KindTOTP} {
		if err := vault.Set(kind, nameWithBidirectionalControl, "hunter2"); !errors.Is(err, ErrUnsafeName) {
			t.Errorf("a new %s with the name was saved: %v", kind, err)
		}
	}
	if err := vault.RenameCredential(KindPassword, "office vms", nameWithBidirectionalControl); !errors.Is(err, ErrUnsafeName) {
		t.Errorf("a credential renamed to the name was saved: %v", err)
	}
	if names := vault.Names(KindPassword); !slices.Equal(names, []string{"office vms"}) {
		t.Errorf("names = %q, want only the first one", names)
	}
}

// 入口で断る前に保存した名前の認証情報は、Vault を開くときに断らず、値の置き換えと、直すための名前の変更もできる。
func TestACredentialNameSavedWithABidirectionalControlIsKeptUntilItIsRenamed(t *testing.T) {
	const passphrase = "correct horse battery staple"
	saved, err := Create(passphrase)
	if err != nil {
		t.Fatal(err)
	}
	// 入口の検査が無かったときに保存した名前を、入口を通さずに置く。
	saved.secrets[KindPassword][nameWithBidirectionalControl] = "hunter2"
	sealed, err := saved.Seal()
	if err != nil {
		t.Fatal(err)
	}

	vault, err := Open(sealed, passphrase)
	if err != nil {
		t.Fatalf("the vault did not open: %v", err)
	}
	if err := vault.Set(KindPassword, nameWithBidirectionalControl, "rotated"); err != nil {
		t.Fatalf("replacing the value under the stored name: %v", err)
	}
	// 画面の編集は、名前を変えないときも、同じ名前への変更と値の置き換えを続けて送る（Service.UpdateCredential）。
	if err := vault.RenameCredential(KindPassword, nameWithBidirectionalControl, nameWithBidirectionalControl); err != nil {
		t.Fatalf("keeping the stored name: %v", err)
	}
	if err := vault.RenameCredential(KindPassword, nameWithBidirectionalControl, "vms\u202eoffice"); !errors.Is(err, ErrUnsafeName) {
		t.Fatalf("the stored name was changed to another name with a control: %v", err)
	}
	if err := vault.RenameCredential(KindPassword, nameWithBidirectionalControl, "office vms"); err != nil {
		t.Fatalf("renaming the stored name: %v", err)
	}
	if value, _ := vault.Secret(KindPassword, "office vms"); value != "rotated" {
		t.Fatalf("value = %q, want the replaced one under the new name", value)
	}
}

// VPN のシークレットの名前はプロファイルの名前で、決まりは internal/vpn が持つ。
func TestAVPNSecretNameIsNotCheckedAsACredentialName(t *testing.T) {
	vault, err := Create("correct horse battery staple")
	if err != nil {
		t.Fatal(err)
	}
	if err := vault.Set(KindVPN, nameWithBidirectionalControl, "[Interface]"); err != nil {
		t.Fatalf("err = %v, want the name left to the rules of VPN profiles", err)
	}
}
