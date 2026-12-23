package sshclient

import (
	"errors"
	"os"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/keys"
)

// errPublicKeyOnly は、IdentityFile が公開鍵だけのファイルで、対になる秘密鍵を ssh-agent が持っていないことを表す。
var errPublicKeyOnly = errors.New("the file holds only a public key, and ssh-agent does not hold its private key")

// errNeedsSecurityKey は、署名にセキュリティキーが要る鍵で、ssh-agent がその鍵を持っていないことを表す。sshc は
// セキュリティキーと通信しないので、ssh-agent に任せる。
var errNeedsSecurityKey = errors.New("the key is on a security key; add it to ssh-agent with ssh-add")

// identityFile は、IdentityFile のファイル1つから、パスフレーズなしで分かることである。
type identityFile struct {
	path string
	// public は公開鍵である。nil なら、復号するまで分からない。
	public ssh.PublicKey
	// encrypted は、パスフレーズが要る秘密鍵の中身である。復号は、サーバーが公開鍵を受け付けたあとにする。
	encrypted []byte
	// signer は、パスフレーズの要らない秘密鍵の署名に使う。
	signer ssh.Signer
	// certificate は、鍵の隣にあるユーザー証明書（<path>-cert.pub）である。無ければ nil。ファイルからは使わず、
	// ssh-agent が持つ同じ証明書を見分けるのに使う。
	certificate ssh.PublicKey
	// problem は、このファイルでは署名できない理由である。ssh-agent が同じ鍵を持っていれば、それでも使える。
	problem error
}

// readIdentityFile は、IdentityFile のファイルを読む。失敗は problem に残し、公開鍵だけでも分かれば返す。
func (a Auth) readIdentityFile(path string) *identityFile {
	file := &identityFile{path: path}
	contents, err := a.read(path)
	if err != nil {
		file.problem = err
	} else {
		file.inspect(contents)
	}
	if file.public == nil {
		file.public = a.publicKeyIn(path + ".pub")
	}
	certificate, ok := a.publicKeyIn(certificatePath(path)).(*ssh.Certificate)
	if ok && certificate.CertType == ssh.UserCert {
		file.certificate = certificate
	}
	return file
}

// certificatePath は、OpenSSH が鍵の証明書を探すファイルの名前である。`ssh-keygen -s` と ssh-add も同じ名前を使う。
func certificatePath(identityPath string) string { return identityPath + "-cert.pub" }

func (file *identityFile) inspect(contents []byte) {
	identity, err := keys.InspectIdentity(contents)
	if err != nil {
		file.problem = err
		return
	}
	file.public = identity.Public
	switch {
	case identity.NeedsSecurityKey():
		file.problem = errNeedsSecurityKey
	case !identity.HasPrivateKey:
		file.problem = errPublicKeyOnly
	case identity.Encrypted:
		file.encrypted = contents
	default:
		file.signer, file.problem = signerFrom(contents, nil)
	}
}

func signerFrom(contents, passphrase []byte) (ssh.Signer, error) {
	private, err := keys.DecodePrivateKey(contents, passphrase)
	if err != nil {
		return nil, err
	}
	return ssh.NewSignerFromKey(private)
}

// publicKeyIn は、公開鍵か証明書だけのファイルを読む。無いか、公開鍵のファイルでなければ nil を返す。
//
// 秘密鍵のファイルから公開鍵が分からないときは、OpenSSH と同じく隣の .pub を読む。秘密鍵が ssh-agent にだけあり、
// 手元には .pub しか無い指定でも、どの鍵のことかが分かる。
func (a Auth) publicKeyIn(path string) ssh.PublicKey {
	contents, err := a.read(path)
	if err != nil {
		return nil
	}
	identity, err := keys.InspectIdentity(contents)
	if err != nil || identity.HasPrivateKey {
		return nil
	}
	return identity.Public
}

// matches は、ssh-agent の鍵が、このファイルの鍵か、隣の証明書かを返す。
func (file *identityFile) matches(held ssh.PublicKey) bool {
	return samePublicKey(file.public, held) || samePublicKey(file.certificate, held)
}

// signable は、このファイルの秘密鍵で署名できる見込みがあるかを返す。
func (file *identityFile) signable() bool { return file.problem == nil }

func (a Auth) read(path string) ([]byte, error) {
	if a.ReadFile != nil {
		return a.ReadFile(path)
	}
	return os.ReadFile(path)
}

// 鍵をどうやって使える形にしたか。接続ログが鍵ごとに言う。
const (
	unlockedWithoutPassphrase = "パスフレーズ無し"
	unlockedWithStored        = "保存済みパスフレーズで復号"
	unlockedWithTyped         = "入力したパスフレーズで復号"
)

// maxPassphraseAttempts は、ひとつの鍵についてパスフレーズを尋ねる回数である。
//
// OpenSSH と同じ 3 回。上限が無いと、間違え続けるユーザーがこの接続を保持し続ける。
const maxPassphraseAttempts = 3

// 前に送ったパスフレーズが違ったときに、もう一度尋ねる問いの前に置く文である。無いと、同じ問いがまた出るだけで、
// 打ち間違えたのか、届かなかったのかが分からない。
const (
	typedPassphraseWrong = "Bad passphrase, try again. "
	savedPassphraseWrong = "Saved passphrase did not unlock this key. "
)

// unlock は、パスフレーズで鍵を復号し、どう復号したかも返す。prompt が nil なら、尋ねずに保存済みのものだけを試す。
//
// 保存されているパスフレーズを先に試す。ユーザーに尋ねる前に、結果を既に持っているかを見る。
func (a Auth) unlock(file *identityFile, prompt Prompter) (ssh.Signer, string, error) {
	refused, whyAgain := keys.ErrPassphraseRequired, ""
	if passphrase, found := a.storedPassphrase(file); found {
		signer, err := signerFrom(file.encrypted, []byte(passphrase))
		if err == nil {
			return signer, unlockedWithStored, nil
		}
		if !errors.Is(err, keys.ErrWrongPassphrase) {
			return nil, "", err
		}
		a.trace.say(connectionlog.Detailed, "鍵%s：保存済みパスフレーズが一致しません。", file.path)
		refused, whyAgain = err, savedPassphraseWrong
	}
	if prompt == nil {
		return nil, "", refused
	}

	for attempt := 0; attempt < maxPassphraseAttempts; attempt++ {
		passphrase, err := prompt.Secret(whyAgain + "Enter passphrase for key '" + file.path + "': ")
		if err != nil {
			return nil, "", err
		}
		signer, err := signerFrom(file.encrypted, []byte(passphrase))
		if err == nil {
			return signer, unlockedWithTyped, nil
		}
		if !errors.Is(err, keys.ErrWrongPassphrase) {
			return nil, "", err
		}
		whyAgain = typedPassphraseWrong
	}
	return nil, "", keys.ErrWrongPassphrase
}

func (a Auth) storedPassphrase(file *identityFile) (string, bool) {
	if a.Stored == nil {
		return "", false
	}
	return a.Stored(file.path)
}
