package keys

import (
	"crypto/sha256"
	"crypto/x509/pkix"
	"encoding/asn1"
	"encoding/base64"
	"encoding/pem"
	"math/big"
	"strings"

	"golang.org/x/crypto/ssh"
)

// x/crypto/ssh は DSA の鍵を読まないので、sshc は DSA の鍵を使用できない。鍵を使用できるかと、鍵のファイルであるかは
// 別なので、ここでは鍵の中身を確かめずに、DSA の鍵のファイルであることだけを見分ける。

// dsaKeyType は、SSH での DSA の鍵の種類の名前である（RFC 4253 の 6.6）。
const dsaKeyType = "ssh-dss"

// dsaPKCS8Algorithm は、PKCS#8 の鍵が DSA であることを表す識別子である（RFC 3279 の 2.3.2）。
var dsaPKCS8Algorithm = asn1.ObjectIdentifier{1, 2, 840, 10040, 4, 1}

// inspectDSAPrivateKey は、block が DSA の秘密鍵のファイルなら、パスフレーズなしで分かることを返す。
func inspectDSAPrivateKey(block *pem.Block) (Material, bool) {
	material := Material{Container: block.Type, Algorithm: AlgorithmDSA, KeyType: dsaKeyType}
	switch block.Type {
	case "DSA PRIVATE KEY":
		material.Encrypted = strings.Contains(block.Headers["Proc-Type"], "ENCRYPTED")
		if !material.Encrypted {
			material.Fingerprint = dsaPEMFingerprint(block.Bytes)
		}
		return material, true
	case "PRIVATE KEY":
		var key struct {
			Version    int
			Algorithm  pkix.AlgorithmIdentifier
			PrivateKey []byte
		}
		_, err := asn1.Unmarshal(block.Bytes, &key)
		return material, err == nil && key.Algorithm.Algorithm.Equal(dsaPKCS8Algorithm)
	}
	header, ok := parseOpenSSHPrivateKeyHeader(block)
	if !ok || !isDSAKeyBlob(header.PublicKey) {
		return Material{}, false
	}
	material.Encrypted = header.encrypted()
	material.Fingerprint = fingerprintOfBlob(header.PublicKey)
	return material, true
}

// dsaPEMFingerprint は、暗号化していない PEM の中身から、対の公開鍵のフィンガープリントを返す。読めなければ空を返す。
func dsaPEMFingerprint(der []byte) string {
	var key struct {
		Version       int
		P, Q, G, Y, X *big.Int
	}
	if _, err := asn1.Unmarshal(der, &key); err != nil {
		return ""
	}
	return fingerprintOfBlob(ssh.Marshal(struct {
		Type       string
		P, Q, G, Y *big.Int
	}{dsaKeyType, key.P, key.Q, key.G, key.Y}))
}

// inspectDSAPublicKey は、line が DSA の公開鍵の行（種類、base64、コメント）なら、分かることを返す。
func inspectDSAPublicKey(line []byte) (PublicKeyInfo, bool) {
	fields := strings.Fields(string(line))
	blob, ok := dsaKeyBlobIn(fields)
	if !ok {
		return PublicKeyInfo{}, false
	}
	return PublicKeyInfo{
		KeyType: dsaKeyType, Algorithm: AlgorithmDSA,
		Fingerprint: fingerprintOfBlob(blob), Comment: strings.Join(fields[2:], " "),
	}, true
}

// isDSAKnownHostsLine は、line が DSA のホスト鍵を書いた known_hosts の行かを返す。
func isDSAKnownHostsLine(line []byte) bool {
	fields := strings.Fields(string(line))
	if len(fields) > 0 && strings.HasPrefix(fields[0], "@") {
		fields = fields[1:]
	}
	if len(fields) == 0 {
		return false
	}
	_, ok := dsaKeyBlobIn(fields[1:])
	return ok
}

// dsaKeyBlobIn は、「種類、base64」で始まる fields が DSA の公開鍵なら、SSH の wire 形式の鍵を返す。
func dsaKeyBlobIn(fields []string) ([]byte, bool) {
	if len(fields) < 2 || fields[0] != dsaKeyType {
		return nil, false
	}
	blob, err := base64.StdEncoding.DecodeString(fields[1])
	return blob, err == nil && isDSAKeyBlob(blob)
}

// isDSAKeyBlob は、SSH の wire 形式の鍵 blob の種類が DSA かを返す。
func isDSAKeyBlob(blob []byte) bool {
	var key struct {
		Type string
		Rest []byte `ssh:"rest"`
	}
	return ssh.Unmarshal(blob, &key) == nil && key.Type == dsaKeyType
}

// fingerprintOfBlob は、SSH の wire 形式の鍵 blob のフィンガープリントを、ssh.FingerprintSHA256 と同じ形で返す。
func fingerprintOfBlob(blob []byte) string {
	sum := sha256.Sum256(blob)
	return "SHA256:" + base64.RawStdEncoding.EncodeToString(sum[:])
}
