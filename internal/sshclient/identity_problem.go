package sshclient

import (
	"errors"
	"io/fs"
	"slices"
	"strings"

	"sshc/internal/keys"
	"sshc/internal/terminal"
)

// errAgentRefusedToSign は、ssh-agent が鍵の一覧には出した鍵で、署名を断ったことを表す。
var errAgentRefusedToSign = errors.New("ssh-agent refused to sign with this key")

// identityProblem は、鍵1本を使えなかった理由である。
type identityProblem struct {
	// name は、設定の鍵ならファイルのパス、ssh-agent だけの鍵ならフィンガープリントである。
	name string
	// shownName は、ユーザーに見せる名前である。ホームフォルダの下のパスは ~ で始める。
	shownName string
	err       error
}

// detail は、CLI の失敗の行と接続ログの詳細に出す理由である。
func (problem identityProblem) detail() string { return problem.name + ": " + problem.err.Error() }

// sentence は、理由と、確認する場所をユーザーに言う文である。
func (problem identityProblem) sentence() string {
	key := problem.shownName
	switch err := problem.err; {
	case errors.Is(err, keys.ErrWrongPassphrase):
		return "秘密鍵 " + key + " のパスフレーズが違います。"
	case errors.Is(err, keys.ErrPassphraseRequired):
		return "秘密鍵 " + key + " のパスフレーズが必要です。"
	case errors.Is(err, fs.ErrNotExist):
		return "秘密鍵 " + key + " が見つかりません。IdentityFileを確認してください。"
	case errors.Is(err, fs.ErrPermission):
		return "秘密鍵 " + key + " を読み込む権限がありません。"
	case errors.Is(err, errCertificateNotUsed):
		return "証明書 " + key + " は使用していません。ssh-addで秘密鍵をssh-agentに追加すると、証明書も使用できます。"
	case errors.Is(err, errNeedsSecurityKey):
		return key + " はセキュリティキーの鍵です。ssh-addでssh-agentに追加すると使用できます。"
	case errors.Is(err, errPublicKeyOnly):
		return key + " は公開鍵のファイルです。対応する秘密鍵をssh-agentに追加するか、IdentityFileに秘密鍵を指定してください。"
	case errors.Is(err, errPublicKeyMismatch):
		return "秘密鍵 " + key + " が、同じ名前の公開鍵（.pub）と一致しません。"
	case errors.Is(err, errAgentRefusedToSign):
		return "ssh-agentが鍵 " + key + " の署名を拒否しました。"
	case errors.Is(err, keys.ErrNotPrivateKey):
		return key + " を鍵のファイルとして読み込めません。IdentityFileを確認してください。"
	default:
		return "秘密鍵 " + key + " を読み込めません：" + err.Error()
	}
}

// identityFailure は、使えなかった鍵の理由を添えた認証の失敗である。
type identityFailure struct {
	// err は、鍵の理由を添える前の失敗（ErrNoIdentity、認証の拒否など）である。
	err      error
	problems []identityProblem
	// agentProblem は、ssh-agent の鍵を読めなかった理由である。読めたか、使わない接続では nil。
	agentProblem error
}

func (failure identityFailure) Error() string {
	reasons := make([]string, 0, len(failure.problems)+1)
	for _, problem := range failure.problems {
		reasons = append(reasons, problem.detail())
	}
	if failure.agentProblem != nil {
		reasons = append(reasons, "agent: "+failure.agentProblem.Error())
	}
	return failure.err.Error() + " (" + strings.Join(reasons, "; ") + ")"
}

func (failure identityFailure) Unwrap() error { return failure.err }

// Is は、鍵ごとの理由のうち、パスフレーズの理由だけを見分けられるようにする。ファイルを読めなかった理由まで
// 見せると、接続が切れた失敗（io.EOF など）と取り違えられる。
func (failure identityFailure) Is(target error) bool {
	if target != keys.ErrWrongPassphrase && target != keys.ErrPassphraseRequired {
		return false
	}
	return slices.ContainsFunc(failure.problems, func(problem identityProblem) bool { return errors.Is(problem.err, target) })
}

// sentence は、画面のターミナルに出す文である。
//
// 使える鍵が残らなかった失敗では、鍵ごとの理由だけを出す。「鍵がありません」と添えると、ある鍵を探すことになる。
func (failure identityFailure) sentence() string {
	var sentence strings.Builder
	noneLeft := errors.Is(failure.err, ErrNoIdentity)
	if !noneLeft || len(failure.problems) == 0 {
		sentence.WriteString(FailureSentence(failure.err))
		if !strings.HasSuffix(sentence.String(), "。") {
			sentence.WriteString("。")
		}
	}
	for _, problem := range failure.problems {
		sentence.WriteString(problem.sentence())
	}
	if noneLeft && failure.agentProblem != nil {
		sentence.WriteString("ssh-agentの鍵を読み取れませんでした。")
	}
	return sentence.String()
}

// newIdentityProblem は、鍵1本を使えなかった理由を作る。
func (p *publicKeyAuthentication) newIdentityProblem(name string, err error) identityProblem {
	return identityProblem{name: name, shownName: terminal.HomeRelativeDirectory(name, p.auth.Home), err: err}
}

// explain は、認証の失敗に、使えなかった鍵の理由を添える。
//
// 途中で切れた接続や取り消した接続には添えない。直すのは鍵ではないからである。
func (p *publicKeyAuthentication) explain(err error) error {
	if p == nil || (len(p.problems) == 0 && p.agentProblem == nil) {
		return err
	}
	failure := identityFailure{err: err, problems: p.problems}
	switch {
	case errors.Is(err, ErrNoIdentity):
		failure.agentProblem = p.agentProblem
		return failure
	case len(p.problems) > 0 && (errors.Is(err, ErrAuthenticationRejected) || errors.Is(err, ErrPromptUnavailable)):
		return failure
	}
	return err
}
