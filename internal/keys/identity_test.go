package keys_test

import (
	"bytes"
	"crypto/rand"
	"crypto/rsa"
	"crypto/x509"
	"encoding/pem"
	"errors"
	"testing"

	"golang.org/x/crypto/ssh"

	"sshc/internal/keys"
)

func TestInspectIdentityReadsThePublicHalfWithoutThePassphrase(t *testing.T) {
	private, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		t.Fatal(err)
	}
	encode := func(passphrase string) []byte {
		encoded, err := keys.EncodePrivateKey(private, "fixture", []byte(passphrase))
		if err != nil {
			t.Fatal(err)
		}
		return encoded
	}
	pkcs1 := x509.MarshalPKCS1PrivateKey(private)
	//lint:ignore SA1019 ssh-keygen -m PEM がいまも書く形式なので、読めることを確かめる。
	encryptedPEM, err := x509.EncryptPEMBlock(rand.Reader, "RSA PRIVATE KEY", pkcs1, []byte("correct horse"), x509.PEMCipherAES128)
	if err != nil {
		t.Fatal(err)
	}

	for _, test := range []struct {
		name          string
		contents      []byte
		hasPrivateKey bool
		encrypted     bool
		hidesPublic   bool
	}{
		{name: "openssh", contents: encode(""), hasPrivateKey: true},
		{name: "encrypted openssh", contents: encode("correct horse"), hasPrivateKey: true, encrypted: true},
		{name: "pem", contents: pem.EncodeToMemory(&pem.Block{Type: "RSA PRIVATE KEY", Bytes: pkcs1}), hasPrivateKey: true},
		{name: "encrypted pem", contents: pem.EncodeToMemory(encryptedPEM), hasPrivateKey: true, encrypted: true, hidesPublic: true},
		{name: "public key", contents: ssh.MarshalAuthorizedKey(signer.PublicKey())},
	} {
		t.Run(test.name, func(t *testing.T) {
			identity, err := keys.InspectIdentity(test.contents)
			if err != nil {
				t.Fatal(err)
			}
			if identity.HasPrivateKey != test.hasPrivateKey || identity.Encrypted != test.encrypted {
				t.Errorf("identity = %+v, want a private key = %t, encrypted = %t", identity, test.hasPrivateKey, test.encrypted)
			}
			if test.hidesPublic {
				if identity.Public != nil {
					t.Errorf("public = %v, want nothing before the passphrase", identity.Public)
				}
				return
			}
			if identity.Public == nil || !bytes.Equal(identity.Public.Marshal(), signer.PublicKey().Marshal()) {
				t.Errorf("public = %v, want the key of the pair", identity.Public)
			}
		})
	}
}

func TestInspectIdentityRefusesAFileThatHoldsNoKey(t *testing.T) {
	for _, contents := range []string{"", "not a key\n", "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n"} {
		if _, err := keys.InspectIdentity([]byte(contents)); !errors.Is(err, keys.ErrNotPrivateKey) {
			t.Errorf("InspectIdentity(%q) = %v, want ErrNotPrivateKey", contents, err)
		}
	}
}
