package keys

import (
	"bytes"
	"crypto/x509/pkix"
	"encoding/asn1"
	"encoding/base64"
	"encoding/pem"
	"errors"
	"math/big"
	"testing"

	"golang.org/x/crypto/ssh"
)

// dsaNumbers は、形だけを DSA の鍵に合わせた、鍵としては使えない数である。
type dsaNumbers struct{ P, Q, G, Y, X *big.Int }

var shapeOfADSAKey = dsaNumbers{P: big.NewInt(1009), Q: big.NewInt(7), G: big.NewInt(3), Y: big.NewInt(81), X: big.NewInt(4)}

func (numbers dsaNumbers) publicBlob() []byte {
	return ssh.Marshal(struct {
		Type       string
		P, Q, G, Y *big.Int
	}{"ssh-dss", numbers.P, numbers.Q, numbers.G, numbers.Y})
}

func (numbers dsaNumbers) publicLine() []byte {
	return []byte("ssh-dss " + base64.StdEncoding.EncodeToString(numbers.publicBlob()) + " old laptop\n")
}

func (numbers dsaNumbers) fingerprint() string { return fingerprintOfBlob(numbers.publicBlob()) }

// pem は、ssh-keygen が OpenSSH 7.7 まで既定で書いた形式のファイルを返す。
func (numbers dsaNumbers) pem(t *testing.T) []byte {
	t.Helper()
	return pem.EncodeToMemory(&pem.Block{Type: "DSA PRIVATE KEY", Bytes: encodeASN1(t, struct {
		Version       int
		P, Q, G, Y, X *big.Int
	}{0, numbers.P, numbers.Q, numbers.G, numbers.Y, numbers.X})})
}

func (numbers dsaNumbers) encryptedPEM() []byte {
	return pem.EncodeToMemory(&pem.Block{
		Type:    "DSA PRIVATE KEY",
		Headers: map[string]string{"Proc-Type": "4,ENCRYPTED", "DEK-Info": "AES-128-CBC,00000000000000000000000000000000"},
		Bytes:   make([]byte, 64),
	})
}

func (numbers dsaNumbers) pkcs8(t *testing.T) []byte {
	t.Helper()
	return pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: encodeASN1(t, struct {
		Version    int
		Algorithm  pkix.AlgorithmIdentifier
		PrivateKey []byte
	}{
		Algorithm: pkix.AlgorithmIdentifier{
			Algorithm:  asn1.ObjectIdentifier{1, 2, 840, 10040, 4, 1},
			Parameters: asn1.RawValue{FullBytes: encodeASN1(t, struct{ P, Q, G *big.Int }{numbers.P, numbers.Q, numbers.G})},
		},
		PrivateKey: encodeASN1(t, numbers.X),
	})})
}

func (numbers dsaNumbers) openSSH(cipher, derivation string) []byte {
	container := append([]byte(openSSHPrivateKeyMagic), ssh.Marshal(struct {
		Cipher, Derivation, DerivationOptions string
		Count                                 uint32
		Public, Private                       []byte
	}{cipher, derivation, "", 1, numbers.publicBlob(), make([]byte, 64)})...)
	return pem.EncodeToMemory(&pem.Block{Type: "OPENSSH PRIVATE KEY", Bytes: container})
}

func encodeASN1(t *testing.T, value any) []byte {
	t.Helper()
	encoded, err := asn1.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return encoded
}

// sshc が使用できない種類の鍵でも、秘密鍵のファイルとして扱う。
func TestADSAPrivateKeyIsStillAPrivateKeyFile(t *testing.T) {
	t.Parallel()
	numbers := shapeOfADSAKey
	for _, test := range []struct {
		name        string
		contents    []byte
		encrypted   bool
		fingerprint string
	}{
		{name: "PEM", contents: numbers.pem(t), fingerprint: numbers.fingerprint()},
		{name: "encrypted PEM", contents: numbers.encryptedPEM(), encrypted: true},
		{name: "PKCS#8", contents: numbers.pkcs8(t)},
		{name: "OpenSSH", contents: numbers.openSSH("none", "none"), fingerprint: numbers.fingerprint()},
		{name: "encrypted OpenSSH", contents: numbers.openSSH("aes256-ctr", "bcrypt"), encrypted: true, fingerprint: numbers.fingerprint()},
	} {
		t.Run(test.name, func(t *testing.T) {
			if kind := ClassifyContents(test.contents); kind != KindPrivateKey {
				t.Errorf("ClassifyContents = %q, want %q", kind, KindPrivateKey)
			}
			material, err := InspectPrivateKey(test.contents)
			if err != nil {
				t.Fatalf("InspectPrivateKey = %v", err)
			}
			if material.Algorithm != AlgorithmDSA || material.KeyType != "ssh-dss" || material.Encrypted != test.encrypted {
				t.Errorf("material = %+v, want a DSA key with encrypted = %t", material, test.encrypted)
			}
			if material.Fingerprint != test.fingerprint {
				t.Errorf("Fingerprint = %q, want %q", material.Fingerprint, test.fingerprint)
			}
		})
	}
}

// 鍵のファイルと見分けることは、その鍵を使えることを意味しない。
func TestADSAPrivateKeyCannotBeDecoded(t *testing.T) {
	t.Parallel()
	for _, contents := range [][]byte{shapeOfADSAKey.pem(t), shapeOfADSAKey.openSSH("none", "none")} {
		if _, err := DecodePrivateKey(contents, nil); !errors.Is(err, ErrNotPrivateKey) {
			t.Errorf("DecodePrivateKey = %v, want ErrNotPrivateKey", err)
		}
	}
}

func TestFilesThatHoldTheDSAPublicKeyAreStillKeyFiles(t *testing.T) {
	t.Parallel()
	line := shapeOfADSAKey.publicLine()
	for name, test := range map[string]struct {
		contents []byte
		want     Kind
	}{
		"public key":         {line, KindPublicKey},
		"known_hosts":        {append([]byte("pelican.example "), line...), KindKnownHosts},
		"marked known_hosts": {append([]byte("@revoked pelican.example "), line...), KindKnownHosts},
		"not a key":          {[]byte("ssh-dss is no longer supported\n"), KindOther},
	} {
		if kind := ClassifyContents(test.contents); kind != test.want {
			t.Errorf("%s: ClassifyContents = %q, want %q", name, kind, test.want)
		}
	}
}

// 隣の公開鍵と組になり、権限の警告も付く。使用できないことは、知らせとして付ける。
func TestADSAKeyIsListedWithItsPublicKeyAsAnUnsupportedType(t *testing.T) {
	t.Parallel()
	workspace := newTestWorkspace(t)
	writeFixture(t, workspace, "id_dsa", shapeOfADSAKey.pem(t), 0o600)
	writeFixture(t, workspace, "id_dsa.pub", shapeOfADSAKey.publicLine(), 0o644)
	writeFixture(t, workspace, "id_exposed", shapeOfADSAKey.encryptedPEM(), 0o644)

	inventory, err := NewScanner(workspace).Scan()
	if err != nil {
		t.Fatalf("Scan error = %v", err)
	}
	key, found := inventory.Find(ItemID("id_dsa"))
	exposed, foundExposed := inventory.Find(ItemID("id_exposed"))
	if !found || !foundExposed {
		t.Fatalf("DSA keys missing from the inventory: %#v", inventory.Items)
	}
	if len(key.Notes) != 1 || key.Notes[0] != NoteUnsupportedKeyType {
		t.Errorf("Notes = %q, want only %q", key.Notes, NoteUnsupportedKeyType)
	}
	group := inventory.Group(key)
	if len(group) != 2 || group[1].RelativePath != "id_dsa.pub" || group[1].Comment != "old laptop" {
		t.Errorf("group = %#v, want the key and its public key", group)
	}
	assertPrivateKeyPermissionRisk(t, exposed, key)
}

// 壊れた鍵まで秘密鍵として扱わないことは、DSA の鍵を見分けるようにしても変わらない。
func TestAPrivateKeyOfAnotherTypeIsNotTakenForADSAKey(t *testing.T) {
	t.Parallel()
	for _, block := range []*pem.Block{
		{Type: "PRIVATE KEY", Bytes: []byte("broken")},
		{Type: "RSA PRIVATE KEY", Bytes: []byte("broken")},
		{Type: "OPENSSH PRIVATE KEY", Bytes: bytes.Repeat([]byte("broken"), 4)},
	} {
		if material, err := InspectPrivateKey(pem.EncodeToMemory(block)); !errors.Is(err, ErrNotPrivateKey) {
			t.Errorf("%s: InspectPrivateKey = %#v, %v, want ErrNotPrivateKey", block.Type, material, err)
		}
	}
}
