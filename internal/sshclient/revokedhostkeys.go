package sshclient

import (
	"bufio"
	"bytes"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"golang.org/x/crypto/ssh"

	"sshc/internal/effective"
)

// RevokedHostKeysFile は、失効させたホスト鍵を並べたファイル（RevokedHostKeys）である。
type RevokedHostKeysFile struct {
	// Path はファイルの絶対パスである。空なら RevokedHostKeys は書かれていない（none を含む）。
	Path string
	// ExpansionError は、ファイル名を決められなかった理由である。nil でなければ、ホスト鍵の照合は
	// 接続を断る。どの鍵が失効しているか分からないまま受け入れないためである。
	ExpansionError error
}

// revokedHostKeysFrom は、設定の RevokedHostKeys をファイルの絶対パスへ展開する。
//
// OpenSSH と同じく、~、${NAME}、トークンを展開する。none はファイルを使わないという意味である。
func revokedHostKeysFrom(values effective.Values, facts effective.LocalFacts, tokens effective.TokenTarget) RevokedHostKeysFile {
	written := noneToEmpty(values.First("revokedhostkeys"))
	if written == "" {
		return RevokedHostKeysFile{}
	}
	path, err := effective.ExpandFilePath(written, facts, tokens)
	if err != nil {
		return RevokedHostKeysFile{ExpansionError: fmt.Errorf("%w: %s: %w", ErrRevokedHostKeysUnreadable, written, err)}
	}
	return RevokedHostKeysFile{Path: path}
}

// refuseRevokedHostKey は、RevokedHostKeys のファイルが key を失効させていれば ErrHostKeyRevoked を返す。
//
// known_hosts との照合より先に見る。OpenSSH と同じく、失効させた鍵は known_hosts に行が残っていても、
// 未知のホストとして尋ねる場面でも受け入れない。ファイルを読めないときは、どの鍵が失効しているか
// 分からないので ErrRevokedHostKeysUnreadable で断る。
func refuseRevokedHostKey(file RevokedHostKeysFile, key ssh.PublicKey) error {
	if file.ExpansionError != nil {
		return file.ExpansionError
	}
	if file.Path == "" {
		return nil
	}
	contents, err := readRevokedHostKeys(file.Path)
	if err != nil {
		return fmt.Errorf("%w: %s: %w", ErrRevokedHostKeysUnreadable, file.Path, err)
	}
	revoked, err := revokedByList(contents, key)
	if err != nil {
		return fmt.Errorf("%w: %s: %w", ErrRevokedHostKeysUnreadable, file.Path, err)
	}
	if revoked {
		return fmt.Errorf("%w: RevokedHostKeys %s lists it", ErrHostKeyRevoked, file.Path)
	}
	return nil
}

// maxRevokedHostKeysSize は、RevokedHostKeys のファイルを読む量の上限である。
//
// 組織が配る失効の一覧は大きくなりうるので、known_hosts を読むときと同じ量にする。上限は、誤って
// 巨大なファイルを指したときにメモリを使い切らないためにある。
const maxRevokedHostKeysSize = 64 << 20

// readRevokedHostKeys は、RevokedHostKeys のファイルを読む。
//
// OpenSSH と同じく、シンボリックリンクをたどり、~/.ssh の外も読む。known_hosts と違い、無い
// ファイルを空として扱わない。OpenSSH は開けない一覧を誤りとして接続を断る。
func readRevokedHostKeys(path string) ([]byte, error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	contents, err := io.ReadAll(io.LimitReader(file, maxRevokedHostKeysSize+1))
	if err != nil {
		return nil, err
	}
	if len(contents) > maxRevokedHostKeysSize {
		return nil, errors.New("the file is too large")
	}
	return contents, nil
}

// revokedByList は、contents（RevokedHostKeys のファイルの中身）が key を失効させているかを答える。
//
// OpenSSH の sshkey_check_revoked と同じく、先頭が KRL の印なら KRL として、そうでなければ公開鍵の
// 並びとして読む。読めない中身は誤りとして返し、呼び手は接続を断る。
func revokedByList(contents []byte, key ssh.PublicKey) (bool, error) {
	if body, isKRL := bytes.CutPrefix(contents, krlMagic); isKRL {
		return krlRevokes(body, key)
	}
	return keyListRevokes(contents, key)
}

// keyListRevokes は、公開鍵を 1 行に 1 つ並べたファイルが key を載せているかを答える。
//
// OpenSSH の sshkey_in_file と同じく、空の行と # で始まる行を飛ばし、公開鍵として読めない行が
// あれば誤りにする。比べるのは公開鍵の部分で、証明書の行はその公開鍵として比べる。
func keyListRevokes(contents []byte, key ssh.PublicKey) (bool, error) {
	offered := publicPart(key).Marshal()
	scanner := bufio.NewScanner(bytes.NewReader(contents))
	// 1 行は RSA の大きな鍵でも数 KiB である。Scanner の既定の上限（64 KiB）を超える行は鍵ではないので、
	// 読めない一覧として断る。
	for number := 1; scanner.Scan(); number++ {
		line := strings.TrimLeft(scanner.Text(), " \t")
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		listed, err := parseListedKey(line)
		if err != nil {
			return false, fmt.Errorf("line %d: %w", number, err)
		}
		if bytes.Equal(publicPart(listed).Marshal(), offered) {
			return true, nil
		}
	}
	return false, scanner.Err()
}

// parseListedKey は、「鍵の種類 base64 [コメント]」の 1 行を読む。書かれた種類と中身の種類が
// 違う行は、OpenSSH と同じく誤りにする。
func parseListedKey(line string) (ssh.PublicKey, error) {
	fields := strings.Fields(line)
	if len(fields) < 2 {
		return nil, errors.New("the line is not a public key")
	}
	blob, err := base64.StdEncoding.DecodeString(fields[1])
	if err != nil {
		return nil, err
	}
	listed, err := ssh.ParsePublicKey(blob)
	if err != nil {
		return nil, err
	}
	if listed.Type() != fields[0] {
		return nil, fmt.Errorf("the key type %s does not match the key", fields[0])
	}
	return listed, nil
}

// publicPart は、証明書ならその公開鍵を、そうでなければ鍵そのものを返す。
func publicPart(key ssh.PublicKey) ssh.PublicKey {
	if certificate, ok := key.(*ssh.Certificate); ok {
		return certificate.Key
	}
	return key
}

// krlMagic は、ssh-keygen -k が書く KRL（鍵の失効の一覧）の先頭の 8 バイトである（PROTOCOL.krl）。
var krlMagic = []byte("SSHKRL\n\x00")

// krlFormatVersion は、OpenSSH が読む KRL の形式の番号である。
const krlFormatVersion = 1

// KRL の節の種類（PROTOCOL.krl）。
const (
	krlSectionCertificates      = 1
	krlSectionExplicitKey       = 2
	krlSectionFingerprintSHA1   = 3
	krlSectionFingerprintSHA256 = 5
)

// errKRLTruncated は、KRL が途中で切れていることを表す。
var errKRLTruncated = errors.New("the KRL is truncated")

// krlRevokes は、KRL（先頭の印のあと）が key を失効させているかを答える。
//
// 素の鍵を失効させる節（鍵そのもの、SHA1 と SHA256 のフィンガープリント）を見る。証明書の節は
// 読み飛ばす。sshc はホストの証明書を受け入れないので、証明書の失効は素の鍵に当たらない。
// 知らない節（署名の節を含む。ssh-keygen は書かない）は、OpenSSH の古い版と新しい版で扱いが
// 違うので、読めない一覧として断る。
func krlRevokes(body []byte, key ssh.PublicKey) (bool, error) {
	reader := krlReader{rest: body}
	if version := reader.uint32(); reader.err == nil && version != krlFormatVersion {
		return false, fmt.Errorf("unsupported KRL format version %d", version)
	}
	// krl_version、generated_date、flags、reserved、comment は失効の判断に使わない。
	reader.skip(8 * 3)
	reader.bytes()
	reader.bytes()

	blob := publicPart(key).Marshal()
	sha1Sum, sha256Sum := sha1.Sum(blob), sha256.Sum256(blob)
	revoked := false
	for reader.err == nil && len(reader.rest) > 0 {
		section := reader.byte()
		entries := krlReader{rest: reader.bytes()}
		switch section {
		case krlSectionCertificates:
			continue
		case krlSectionExplicitKey:
			revoked = entries.contains(blob) || revoked
		case krlSectionFingerprintSHA1:
			revoked = entries.contains(sha1Sum[:]) || revoked
		case krlSectionFingerprintSHA256:
			revoked = entries.contains(sha256Sum[:]) || revoked
		default:
			return false, fmt.Errorf("unsupported KRL section %d", section)
		}
		if entries.err != nil {
			return false, entries.err
		}
	}
	return revoked, reader.err
}

// krlReader は、SSH の形式（big endian の数、長さ付きのバイト列）で KRL を前から読む。
//
// 途中で切れていたら err に残し、以後は空を返す。呼び手は最後に err を見ればよい。
type krlReader struct {
	rest []byte
	err  error
}

func (r *krlReader) take(size int) []byte {
	if r.err != nil {
		return nil
	}
	if size < 0 || len(r.rest) < size {
		r.err = errKRLTruncated
		return nil
	}
	taken := r.rest[:size]
	r.rest = r.rest[size:]
	return taken
}

func (r *krlReader) skip(size int) { r.take(size) }

func (r *krlReader) byte() byte {
	if taken := r.take(1); taken != nil {
		return taken[0]
	}
	return 0
}

func (r *krlReader) uint32() uint32 {
	if taken := r.take(4); taken != nil {
		return binary.BigEndian.Uint32(taken)
	}
	return 0
}

// bytes は、長さ付きのバイト列（SSH の string）をひとつ読む。
func (r *krlReader) bytes() []byte {
	size := r.uint32()
	if r.err != nil {
		return nil
	}
	return r.take(int(size))
}

// contains は、残りをすべて長さ付きのバイト列の並びとして読み、want と同じものがあるかを答える。
func (r *krlReader) contains(want []byte) bool {
	found := false
	for r.err == nil && len(r.rest) > 0 {
		found = bytes.Equal(r.bytes(), want) || found
	}
	return found
}
