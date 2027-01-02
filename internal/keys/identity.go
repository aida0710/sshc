package keys

import (
	"encoding/pem"
	"errors"
	"fmt"
	"strings"

	"golang.org/x/crypto/ssh"
)

// Identity は、ssh_config の IdentityFile に書けるファイル（秘密鍵、公開鍵、証明書）から、パスフレーズなしで
// 分かることである。
type Identity struct {
	// Public は公開鍵か証明書である。古い PEM を暗号化したファイルは公開鍵を平文で持たないので、nil になる。
	Public ssh.PublicKey
	// HasPrivateKey は、秘密鍵のファイルかを表す。false なら公開鍵だけのファイルである。
	HasPrivateKey bool
	// Encrypted は、秘密鍵を使うのにパスフレーズが要るかを表す。
	Encrypted bool
}

// NeedsSecurityKey は、署名にセキュリティキー（FIDO2）が要る鍵かを返す。秘密鍵のファイルにあるのは鍵の本体ではなく、
// セキュリティキーの中の鍵を指す値なので、ファイルだけでは署名できない。
func (identity Identity) NeedsSecurityKey() bool {
	if identity.Public == nil {
		return false
	}
	algorithm := algorithmForKeyType(identity.Public.Type())
	return algorithm == AlgorithmEd25519SK || algorithm == AlgorithmECDSASK
}

// InspectIdentity は、IdentityFile のファイルの中身を読む。鍵のファイルでなければ ErrNotPrivateKey を返す。
func InspectIdentity(contents []byte) (Identity, error) {
	block, _ := pem.Decode(contents)
	if block == nil {
		public, _, _, _, err := ssh.ParseAuthorizedKey(contents)
		if err != nil {
			return Identity{}, fmt.Errorf("%w: %s", ErrNotPrivateKey, err)
		}
		return Identity{Public: public}, nil
	}
	if identity, ok := inspectOpenSSHPrivateKey(block); ok {
		return identity, nil
	}
	private, err := ssh.ParseRawPrivateKey(contents)
	if err != nil {
		var missing *ssh.PassphraseMissingError
		if errors.As(err, &missing) {
			return Identity{Public: missing.PublicKey, HasPrivateKey: true, Encrypted: true}, nil
		}
		return Identity{}, fmt.Errorf("%w: %s", ErrNotPrivateKey, err)
	}
	signer, err := ssh.NewSignerFromKey(private)
	if err != nil {
		return Identity{}, fmt.Errorf("%w: %s", ErrNotPrivateKey, err)
	}
	return Identity{Public: signer.PublicKey(), HasPrivateKey: true}, nil
}

// openSSHPrivateKeyMagic は、OpenSSH の形式の秘密鍵の先頭にある印である（openssh-portable の PROTOCOL.key）。
const openSSHPrivateKeyMagic = "openssh-key-v1\x00"

// inspectOpenSSHPrivateKey は、OpenSSH の形式の秘密鍵から、平文で入っている公開鍵を読む。
//
// x/crypto/ssh に任せないのは、セキュリティキー（sk-）の鍵のファイルを「知らない種類の鍵」として断り、
// 公開鍵も返さないからである。
func inspectOpenSSHPrivateKey(block *pem.Block) (Identity, bool) {
	header, ok := parseOpenSSHPrivateKeyHeader(block)
	if !ok {
		return Identity{}, false
	}
	public, err := ssh.ParsePublicKey(header.PublicKey)
	if err != nil {
		return Identity{}, false
	}
	return Identity{Public: public, HasPrivateKey: true, Encrypted: header.encrypted()}, true
}

// openSSHPrivateKeyHeader は、OpenSSH の形式の秘密鍵のうち、暗号化しない部分である。
type openSSHPrivateKeyHeader struct {
	CipherName string
	KdfName    string
	KdfOpts    string
	NumKeys    uint32
	PublicKey  []byte
	Private    []byte `ssh:"rest"`
}

func (header openSSHPrivateKeyHeader) encrypted() bool { return header.CipherName != "none" }

func parseOpenSSHPrivateKeyHeader(block *pem.Block) (openSSHPrivateKeyHeader, bool) {
	container, found := strings.CutPrefix(string(block.Bytes), openSSHPrivateKeyMagic)
	if !found {
		return openSSHPrivateKeyHeader{}, false
	}
	var header openSSHPrivateKeyHeader
	err := ssh.Unmarshal([]byte(container), &header)
	return header, err == nil
}
