package sshclient

import (
	"context"
	"io"
	"slices"
	"strings"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
)

// handshakeAuthentication は、ハンドシェイク1回分の認証である。
//
// x/crypto/ssh は、試す方式を ClientConfig.Auth の並びから選び、方式を1つ試すたびに AuthCallback を呼ぶ。両方が
// 同じ状態（どの鍵まで試したか）を見るので、ここにまとめて持つ。
type handshakeAuthentication struct {
	auth   Auth
	target Target
	// prompt は尋ねる手段である。nil なら、尋ねる方式を試さない。
	prompt Prompter
	// abortable は、prompt がユーザーに尋ねるものなら、打ち切られたかを覚えている prompt である。尋ねない接続では nil。
	abortable *abortRememberingPrompter
	// stored は、この接続を通して一度しか出さない保存済みの認証情報である。方式をまたいでひとつなのは、password と
	// keyboard-interactive の両方を提示するサーバーへ、同じ間違った結果を二度送らないためである。
	stored storedCredentials

	methods []ssh.AuthMethod
	// publicKeys は公開鍵認証である。試さない接続では nil。
	publicKeys *publicKeyAuthentication
	progress   authenticationProgress
	// partialSuccesses は、サーバーが「通ったが、まだ足りない」と答えた回数である。
	partialSuccesses int
	// serverMethods は、サーバーが最後に受け付けると言った認証方式である。x/crypto/ssh はこれを失敗の文に
	// 入れないので、認証に失敗した理由を言えるのは、ここで覚えた値だけである。
	serverMethods []string
	// failedMethods は、試して通らなかった方式の、試した順の並びである。
	failedMethods []string
	closers       []io.Closer
}

// newHandshakeAuthentication は、この接続で試す認証方式を、試す順に組み立てる。
//
// どれが通るかを決めるのはサーバーである。x/crypto/ssh は、サーバーが提示した方式と突き合わせて、この順に試す。
func newHandshakeAuthentication(auth Auth, target Target, prompt Prompter) *handshakeAuthentication {
	var abortable *abortRememberingPrompter
	if prompt != nil && !isNonInteractive(prompt) {
		abortable = &abortRememberingPrompter{prompter: prompt}
		prompt = abortable
	}
	if isNonInteractive(prompt) {
		// provider が無いなら password 系を組み立てない。provider がある場合も、
		// ここでは vault を読まず、サーバーが実際に方式を提示した callback 内で
		// 初めて stored を呼ぶ。publickey で通る接続が password を取り出しては
		// ならない。
		if (auth.Password == nil && auth.TOTP == nil) || target.Alias == "" {
			prompt = nil
		}
	}
	authentication := &handshakeAuthentication{
		auth: auth, target: target, prompt: prompt, abortable: abortable, stored: auth.newStoredCredentials(target),
		progress: authenticationProgress{trace: auth.trace},
	}
	order := target.Methods.Order()
	auth.trace.say(connectionlog.Detailed, "認証方式の候補（試す順）：%s", strings.Join(order, ", "))
	for _, kind := range order {
		if method, ok := authentication.method(kind); ok {
			authentication.methods = append(authentication.methods, method)
		}
	}
	return authentication
}

// method は、認証方式ひとつを組み立てる。この接続では試せないなら false を返す。
func (h *handshakeAuthentication) method(kind string) (ssh.AuthMethod, bool) {
	trace := h.auth.trace
	switch kind {
	case publicKeyMethod:
		h.publicKeys = newPublicKeyAuthentication(h.auth, h.target, h.prompt)
		if h.publicKeys == nil {
			trace.say(connectionlog.Detailed, "publickeyは試しません：IdentityFileが無く、ssh-agentも使いません。")
			return nil, false
		}
		h.publicKeys.registerAgent = func(closer io.Closer) { h.closers = append(h.closers, closer) }
		return h.publicKeys.method(), true
	case "keyboard-interactive", "password":
		if h.prompt == nil {
			trace.say(connectionlog.Detailed, "%sは試しません：非対話で、保存済みパスワードもTOTPもありません。", kind)
			return nil, false
		}
		method := ssh.KeyboardInteractive(h.auth.keyboard(h.target, h.prompt, h.stored))
		if kind == "password" {
			method = ssh.PasswordCallback(h.auth.password(h.target, h.prompt, h.stored))
		}
		return ssh.RetryableAuthMethod(method, maxPasswordAttempts), true
	}
	return nil, false
}

// configure は、config がこの認証を使うようにする。ctx は、config で行うハンドシェイクの ctx である。
func (h *handshakeAuthentication) configure(ctx context.Context, config *ssh.ClientConfig) {
	if h.publicKeys != nil {
		h.publicKeys.ctx = ctx
	}
	config.Auth = h.methods
	config.AuthCallback = h.next
}

// next は、方式を1つ試したあとに x/crypto/ssh が呼ぶ。方式もエラーも返さなければ、x/crypto/ssh が ClientConfig.Auth
// から次の方式を選ぶ。エラーを返すと、認証はそこで終わる。
func (h *handshakeAuthentication) next(attempted *ssh.ClientAuthContext) (ssh.AuthMethod, error) {
	h.serverMethods = attempted.AllowedMethods
	h.failedMethods = attempted.TriedMethods
	h.progress.describe(attempted)
	if h.abortable != nil && h.abortable.aborted {
		return nil, ErrPromptAborted
	}
	if method, ok := h.nextPublicKeyMethod(attempted); ok {
		return method, nil
	}
	return nil, nil
}

// nextPublicKeyMethod は、公開鍵認証を続けるときの方式を返す。
//
// x/crypto/ssh は、一度失敗した方式を選び直さない。署名に失敗した鍵の次の鍵と、鍵を2本求めるサーバー
// （AuthenticationMethods publickey,publickey）の2本目は、ここから渡さないと試されない。
func (h *handshakeAuthentication) nextPublicKeyMethod(attempted *ssh.ClientAuthContext) (ssh.AuthMethod, bool) {
	succeeded := attempted.PartialSuccessMethods
	partlySucceeded := len(succeeded) > h.partialSuccesses
	h.partialSuccesses = len(succeeded)
	if h.publicKeys == nil || !slices.Contains(attempted.AllowedMethods, publicKeyMethod) {
		return nil, false
	}
	if partlySucceeded && succeeded[len(succeeded)-1] == publicKeyMethod {
		return h.publicKeys.method(), true
	}
	return h.publicKeys.remainingMethod()
}

// explain は、ハンドシェイクの失敗に、この認証で分かったこと（サーバーが受け付ける方式、パスワードの期限切れ、使えなかった
// 鍵の理由）を添える。
func (h *handshakeAuthentication) explain(err error) error {
	err = withPasswordChangeRequest(withServerMethods(err, h.serverMethods), h.failedMethods)
	return h.publicKeys.explain(err)
}

// close は、認証のために開いた ssh-agent の接続を閉じる。
func (h *handshakeAuthentication) close() { closeAll(h.closers) }
