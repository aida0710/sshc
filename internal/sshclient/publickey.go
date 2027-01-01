package sshclient

import (
	"context"
	"errors"
	"fmt"
	"io"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/keys"
	"sshc/internal/terminal"
)

// ErrNoIdentity は、公開鍵認証に使える鍵がひとつも無いことを報告する。
var ErrNoIdentity = errors.New("no usable identity file or agent key")

// publicKeyMethod は、公開鍵認証の方式の名前（RFC 4252）である。
const publicKeyMethod = "publickey"

// publicKeyAuthentication は、ハンドシェイク1回分の公開鍵認証である。どの鍵をどの順で試し、どこまで進んだかを持つ。
//
// x/crypto/ssh は、公開鍵だけを見せて、サーバーが受け付けた鍵にだけ署名を求める。そこで、鍵の復号は署名を求められる
// まで待つ（offeredIdentity）。署名に失敗すると、x/crypto/ssh は残りの鍵を試さずに公開鍵認証を終えるので、残りの鍵は
// 次の公開鍵認証として渡す（remainingMethod）。
type publicKeyAuthentication struct {
	// ctx はハンドシェイクの ctx である。x/crypto/ssh の callback は ctx を受け取らないので、ここに持つ。
	ctx  context.Context
	auth Auth
	// target は接続先、prompt は尋ねる手段である。prompt が nil なら尋ねない。
	target Target
	prompt Prompter
	// registerAgent は、開いた ssh-agent の接続を、ハンドシェイクのあとに閉じる側へ渡す。
	registerAgent func(io.Closer)

	loaded     bool
	identities []*identity
	// next は、次に試す鍵の位置である。
	next int
	// problems は、使えなかった鍵の理由である。
	problems []identityProblem
	// agentProblem は、ssh-agent の鍵を読めなかった理由である。
	agentProblem error
}

// newPublicKeyAuthentication は、試す鍵がありうる接続なら公開鍵認証を組み立てる。ありえなければ nil を返す。
//
// OpenSSH の既定の探索順（~/.ssh/id_ed25519 など）は持たない。バージョンとビルドで変わる表であり、
// internal/effective が IdentityFile の既定を持たないのと同じ理由である。
func newPublicKeyAuthentication(auth Auth, target Target, prompt Prompter) *publicKeyAuthentication {
	if len(target.Identities) == 0 && (target.IdentitiesOnly || auth.agentFor(target) == nil) {
		return nil
	}
	if isNonInteractive(prompt) {
		prompt = nil
	}
	return &publicKeyAuthentication{auth: auth, target: target, prompt: prompt}
}

// method は、最初の鍵から試す認証方式である。
//
// 鍵を読むのは、サーバーが公開鍵認証を提示してからである。接続を始める前に読むと、公開鍵認証を提示すらしない
// サーバーのために ssh-agent のロック解除を求めることがある。
func (p *publicKeyAuthentication) method() ssh.AuthMethod {
	return ssh.PublicKeysCallback(func() ([]ssh.Signer, error) {
		p.auth.observe(publicKeyMethod)
		// PreferredAuthentications で鍵を後ろに置いた接続は、断られたパスワードのあとで鍵で通る。
		p.auth.typedPasswords.forget(p.target)
		if !p.loaded {
			p.load()
		}
		p.next = 0
		return p.offer()
	})
}

// remainingMethod は、まだ試していない鍵から続ける認証方式を返す。残っていなければ false を返す。
func (p *publicKeyAuthentication) remainingMethod() (ssh.AuthMethod, bool) {
	if p == nil || !p.loaded {
		return nil, false
	}
	for _, candidate := range p.identities[p.next:] {
		if !candidate.failed {
			return ssh.PublicKeysCallback(p.offer), true
		}
	}
	return nil, false
}

// load は、設定の鍵と ssh-agent の鍵を読み、試す順に並べる。
func (p *publicKeyAuthentication) load() {
	p.loaded = true
	files := make([]*identityFile, 0, len(p.target.Identities))
	for _, path := range p.target.Identities {
		file := p.auth.readIdentityFile(path)
		if file.encrypted != nil && !p.canUnlock(file) {
			file.problem = keys.ErrPassphraseRequired
		}
		files = append(files, file)
	}
	p.identities = orderIdentities(files, p.agentSigners(), p.target.IdentitiesOnly)
	for _, file := range files {
		p.describe(file)
		p.noteUnusedCertificate(file)
	}
	p.auth.trace.say(connectionlog.Detailed, "公開鍵認証で試す鍵：%d件", len(p.identities))
}

// canUnlock は、パスフレーズ付きの鍵を復号できる見込みがあるかを返す。尋ねない接続で、保存済みパスフレーズの無い鍵を
// サーバーに見せても、署名できずに、サーバーが数える失敗の回数だけが増える。
func (p *publicKeyAuthentication) canUnlock(file *identityFile) bool {
	if p.prompt != nil {
		return true
	}
	_, found := p.auth.storedPassphrase(file)
	return found
}

// describe は、設定の鍵1本を使えるかを接続ログに書く。他の鍵で通れば、使えなかった鍵のことを言うのは接続ログだけである。
func (p *publicKeyAuthentication) describe(file *identityFile) {
	trace := p.auth.trace
	heldByAgent := false
	for _, candidate := range p.identities {
		if candidate.file == file && candidate.fromAgent {
			trace.say(connectionlog.Detailed, "鍵%s：%s（ssh-agentの鍵）", file.path, describeKey(candidate.public))
			heldByAgent = true
		}
	}
	switch {
	case heldByAgent:
	case !file.signable():
		p.giveUpOn(file.path, file.problem)
	case file.signer != nil:
		trace.say(connectionlog.Detailed, "鍵%s：%s（%s）", file.path, describeKey(file.public), unlockedWithoutPassphrase)
	case file.public != nil:
		trace.say(connectionlog.Detailed, "鍵%s：%s（パスフレーズ付き。サーバーが受け付けたら復号します）", file.path, describeKey(file.public))
	default:
		trace.say(connectionlog.Detailed, "鍵%s：パスフレーズ付きで、公開鍵が分かりません。順番が来たら復号します。", file.path)
	}
}

// errCertificateNotUsed は、鍵の隣に証明書があるのに、ssh-agent がその証明書を持っていないことを表す。sshc は証明書を
// ファイルからは使わない。
var errCertificateNotUsed = errors.New("the certificate was not used; add the key to ssh-agent with ssh-add to use it")

// noteUnusedCertificate は、鍵の隣の証明書を使わないときに、そのことを覚え、接続ログに書く。証明書だけを受け付ける
// サーバーでは、鍵が断られた理由になる。
func (p *publicKeyAuthentication) noteUnusedCertificate(file *identityFile) {
	if file.certificate == nil {
		return
	}
	for _, candidate := range p.identities {
		if samePublicKey(candidate.public, file.certificate) {
			return
		}
	}
	path := certificatePath(file.path)
	p.auth.trace.say(connectionlog.Detailed, "証明書%sは使用しません。ssh-addで秘密鍵をssh-agentに追加すると、証明書も使用できます。", path)
	p.problems = append(p.problems, p.newIdentityProblem(path, errCertificateNotUsed))
}

// giveUpOn は、鍵を使えなかった理由を覚え、接続ログに書く。
func (p *publicKeyAuthentication) giveUpOn(name string, err error) {
	p.auth.trace.say(connectionlog.Detailed, "鍵%sは使用できません：%v", name, err)
	p.problems = append(p.problems, p.newIdentityProblem(name, err))
}

func (p *publicKeyAuthentication) agentSigners() []ssh.Signer {
	connector := p.auth.agentFor(p.target)
	if connector == nil {
		if p.target.IdentityAgent.Disabled {
			p.auth.trace.say(connectionlog.Detailed, "IdentityAgentの指定によりssh-agentは使いません。")
		}
		return nil
	}
	signers, err := p.auth.agentSigners(p.ctx, connector, p.registerAgent)
	if err != nil {
		p.auth.trace.say(connectionlog.Detailed, "ssh-agentの鍵は使用できません：%v", err)
		p.agentProblem = err
	}
	return signers
}

// offer は、次に試す鍵から、公開鍵を続けて見せられるところまでを返す。
//
// 公開鍵が分からない鍵は、番が来てから復号する。手前の鍵で通れば、パスフレーズを尋ねずに済む。
func (p *publicKeyAuthentication) offer() ([]ssh.Signer, error) {
	var offered []ssh.Signer
	for ; p.next < len(p.identities); p.next++ {
		candidate := p.identities[p.next]
		if candidate.failed {
			continue
		}
		if candidate.public == nil {
			if len(offered) > 0 {
				break
			}
			if err := p.unlock(candidate); errors.Is(err, ErrPromptAborted) {
				return nil, err
			} else if err != nil {
				continue
			}
		}
		offered = append(offered, offeredIdentity{identity: candidate, authentication: p, position: p.next})
	}
	if len(offered) == 0 {
		return nil, ErrNoIdentity
	}
	return offered, nil
}

// errPublicKeyMismatch は、復号した秘密鍵が、サーバーに見せた公開鍵と対にならないことを表す。隣の .pub が別の鍵の
// ものだったときに起きる。
var errPublicKeyMismatch = errors.New("the private key does not match the public key beside it")

func (p *publicKeyAuthentication) unlock(candidate *identity) error {
	signer, unlockedBy, err := p.auth.unlock(candidate.file, p.prompt)
	if err == nil && candidate.public != nil && !samePublicKey(signer.PublicKey(), candidate.public) {
		err = errPublicKeyMismatch
	}
	if errors.Is(err, ErrPromptAborted) {
		return err
	}
	if err != nil {
		candidate.failed = true
		p.giveUpOn(candidate.file.path, err)
		return err
	}
	candidate.signer, candidate.public = signer, signer.PublicKey()
	p.auth.trace.say(connectionlog.Detailed, "鍵%s：%s（%s）", candidate.file.path, describeKey(candidate.public), unlockedBy)
	return nil
}

// warnAboutPermission は、ほかのユーザーの権限が付いている秘密鍵のことを、接続ログの設定に関係なく1行出す。
//
// OpenSSH はこの鍵を使わないが、sshc は使う。今つながっている接続を止めずに、直すように伝えるためである。
func (p *publicKeyAuthentication) warnAboutPermission(file *identityFile) {
	permission, exposed := permissionForOthers(file.path)
	if !exposed {
		return
	}
	p.auth.trace.announceOnce(fmt.Sprintf(
		"秘密鍵 %s に、ほかのユーザーの権限が付いています（%#o）。chmod 600で、自分だけの権限に変更してください。",
		terminal.HomeRelativeDirectory(file.path, p.auth.Home), permission))
}

// offeredIdentity は、x/crypto/ssh に渡す鍵である。
type offeredIdentity struct {
	identity       *identity
	authentication *publicKeyAuthentication
	// position は、試す鍵の並びの中の位置である。
	position int
}

func (o offeredIdentity) PublicKey() ssh.PublicKey { return o.identity.public }

func (o offeredIdentity) Sign(random io.Reader, data []byte) (*ssh.Signature, error) {
	return o.SignWithAlgorithm(random, data, "")
}

// SignWithAlgorithm は、サーバーが受け付けた鍵で署名する。
//
// ssh.AlgorithmSigner を実装しないと、x/crypto/ssh は RSA の鍵を SHA-1 の署名（ssh-rsa）でしか使わず、今の OpenSSH に
// 断られる。
func (o offeredIdentity) SignWithAlgorithm(random io.Reader, data []byte, algorithm string) (*ssh.Signature, error) {
	o.describeAccepted()
	signature, err := o.sign(random, data, algorithm)
	if err != nil {
		// x/crypto/ssh は公開鍵認証をここで終える。次は、この鍵の次から試す。
		o.identity.failed = true
		o.authentication.next = o.position + 1
		return nil, ErrNoIdentity
	}
	return signature, nil
}

// describeAccepted は、サーバーが受け付けた鍵を接続ログに書く。鍵が何本もあるとき、どれで通ったかは、試す鍵の
// 一覧だけでは分からない。
func (o offeredIdentity) describeAccepted() {
	trace, fingerprint := o.authentication.auth.trace, ssh.FingerprintSHA256(o.identity.public)
	if o.identity.file == nil {
		trace.say(connectionlog.Detailed, "サーバーがssh-agentの鍵を受け付けました：%s", fingerprint)
		return
	}
	trace.say(connectionlog.Detailed, "サーバーが鍵%sを受け付けました：%s", o.identity.file.path, fingerprint)
}

func (o offeredIdentity) sign(random io.Reader, data []byte, algorithm string) (*ssh.Signature, error) {
	if o.identity.signer == nil {
		if err := o.authentication.unlock(o.identity); err != nil {
			return nil, err
		}
	}
	if !o.identity.fromAgent {
		o.authentication.warnAboutPermission(o.identity.file)
	}
	sign := o.identity.signer.Sign
	if selecting, ok := o.identity.signer.(ssh.AlgorithmSigner); ok {
		sign = func(random io.Reader, data []byte) (*ssh.Signature, error) {
			return selecting.SignWithAlgorithm(random, data, algorithm)
		}
	}
	signature, err := sign(random, data)
	if err != nil {
		if o.identity.fromAgent {
			err = fmt.Errorf("%w: %w", errAgentRefusedToSign, err)
		}
		o.authentication.giveUpOn(o.identity.name(), err)
	}
	return signature, err
}
