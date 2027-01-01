package sshclient

import (
	"strings"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/terminal"
	"sshc/internal/totp"
)

// maxPasswordAttempts は、OpenSSH の NumberOfPasswordPrompts と同じ再試行回数。
const maxPasswordAttempts = 3

// Auth は、認証に使えるものの全体である。
type Auth struct {
	// Stored は、その鍵について保存されているパスフレーズを返す。
	//
	// vault を見るのはここである。尋ねた結果は保存しない。保存は
	// Secrets 画面の仕事であり、接続の途中で暗黙に永続化しない。打ったパスワードを保存するのも、
	// 認証が通ったあとにユーザーが答えたときだけである（Dialer.OfferPasswordSave）。
	Stored func(path string) (string, bool)
	// Password は、その alias について保存されているアカウントパスワードを返す。
	//
	// Stored とは別の名前空間である。Stored は秘密鍵のロック解除に使い、
	// Password はリモートアカウントの認証に使う。
	// 取り違えれば、鍵を開くためのシークレットがそのままリモートへ送られる。
	Password func(target Target) (string, bool)
	// PasswordStopped は、パスワードを保存してあるのに、確認したときから行き先が変わって渡せないかを返す。
	// nil なら、保存が無いときと見分けない。
	PasswordStopped func(target Target) bool
	// TOTP は、明示的なワンタイムコード質問にだけ現在のコードを返す。
	// provisioning secretの判定と時刻依存の生成はprovider側に閉じ込める。
	TOTP func(target Target, question string) (string, bool)
	// Agent は ssh-agent の宛先と開き方である。nil か宛先が空なら agent は使わない。
	Agent AgentConnector
	// AgentAt は、設定の IdentityAgent が名指した宛先の agent を返す。nil なら、名指した agent は
	// 使えず、その接続では agent を使わない。
	AgentAt func(address string) AgentConnector
	// Home は、このマシンのユーザーのホームフォルダである。失敗の文で、鍵のパスを ~ から始まる短い形にする。
	Home string
	// ReadFile は鍵ファイルを読む。テストがフィクスチャを渡すためにある。
	// nil なら os.ReadFile。
	ReadFile func(path string) ([]byte, error)
	// Observe は、方式が実際に試された瞬間に呼ばれる。
	//
	// ssh.AuthMethod は暗号化された interface なので、外から包めない。
	// どの方式で通ったかを言えるのは、方式を組み立てるここだけである。
	Observe func(method string)
	// ObserveCredential は、保存済みの認証情報を認証質問へ使えたかを、シークレットを
	// 渡さずに報告する。接続ログ専用であり、コードや質問への回答は含めない。
	ObserveCredential func(target Target, event CredentialEvent, echoed bool)
	// typedPasswords は、この接続の行き先で打ったパスワードを覚える。Dialer.connect が接続ごとの
	// 複製に置く。nil なら覚えない。
	typedPasswords *typedPasswordRecorder
	// trace は、この接続の接続ログである。authWithTrace が接続ごとの複製に
	// 置く。共有の Auth には無く、nil のまま呼んでも何も書かない。
	//
	// シークレットは書かない。鍵はフィンガープリントで、パスフレーズとパスワードは出どころ
	// （保存済みか、入力か）だけで言う。
	trace *tracer
}

// CredentialEvent は、認証中の保存済みの認証情報に関する安全な診断である。
type CredentialEvent string

const (
	CredentialTOTPUsed        CredentialEvent = "totp_used"
	CredentialTOTPUnavailable CredentialEvent = "totp_unavailable"
)

func (a Auth) observe(method string) {
	if a.Observe != nil {
		a.Observe(method)
	}
}

func (a Auth) observeCredential(target Target, event CredentialEvent, echoed bool) {
	if a.ObserveCredential != nil {
		a.ObserveCredential(target, event, echoed)
	}
}

// password は、パスワード方式の結果を作る。
//
// 保存されているなら、それを出す。保管庫に置いてあるのに毎回尋ねるなら、
// 置く意味が無い。
func (a Auth) password(target Target, prompt Prompter, stored storedCredentials) func() (string, error) {
	// typed は、この接続で、打ったパスワードをもう送ったかである。また尋ねられたのは、それが拒否されたからである。
	typed := false
	return func() (string, error) {
		a.observe("password")
		rejected := stored.password.noteAsked()
		if password, found := stored.password.take(); found {
			a.trace.say(connectionlog.Detailed, "保存済みパスワードを送ります。")
			return password, nil
		}
		prefix := ""
		switch {
		case rejected:
			prefix = "Saved password was rejected. "
			a.trace.say(connectionlog.Detailed, "保存済みパスワードが拒否されました。パスワードの入力を求めます。")
		case typed:
			prefix = typedPasswordRejected + " "
			a.trace.say(connectionlog.Detailed, "入力したパスワードが拒否されました。もう一度入力を求めます。")
		case stored.password.isStopped():
			prefix = storedPasswordStopped + " "
			a.trace.say(connectionlog.Detailed, "接続先の設定が変わったため、保存済みパスワードを使いません。パスワードの入力を求めます。")
		default:
			a.trace.say(connectionlog.Detailed, "パスワードの入力を求めます。")
		}
		answer, err := prompt.Secret(prefix + "Password for " + authenticationTarget(target) + ": ")
		if err == nil {
			a.typedPasswords.note(target, answer)
			typed = true
		}
		return answer, stored.explainUnanswered(err)
	}
}

// typedPasswordRejected は、打ったパスワードが拒否されて、もう一度尋ねるときに前に置く行である。
// これが無いと、同じ問いがまた出るだけで、打ち間違えたのか届かなかったのかが分からない。文は
// OpenSSH のものにそろえる。
const typedPasswordRejected = "Permission denied, please try again."

// storedPasswordStopped は、保存済みのパスワードがあるのに使わないときに、尋ねる前に置く行である。これが無いと、
// 保存したはずのパスワードをなぜ尋ねられるのかが分からない。文は `sshc ssh` の警告にそろえる。
const storedPasswordStopped = "Saved password was not used because the authentication route changed; confirm it in Connections."

// keyboard は、keyboard-interactive の結果を作る。
//
// 保存されたパスワードで返すのは、問いがひとつで、画面に出さないときだけ
// である。それがパスワードを聞かれている形であり、普通の Linux はパスワードを
// この方式で聞いてくる。問いが複数あるもの（2FA）や、結果を画面に出す問いに
// パスワードを差し出す意味は無く、差し出せばそれは間違った結果になる。
func (a Auth) keyboard(target Target, prompt Prompter, stored storedCredentials) ssh.KeyboardInteractiveChallenge {
	// typedPassword は、この接続で、打ったパスワードをもう送ったかである。またパスワードを尋ねられたのは、
	// それが拒否されたからである（2段の認証で次に認証コードを尋ねるのは拒否ではない）。
	typedPassword := false
	// answeredQuestions は、この接続で、ログインのパスワードで答えた問いである。
	answeredQuestions := map[string]bool{}
	return func(name, instruction string, questions []string, echos []bool) ([]string, error) {
		a.observe("keyboard-interactive")
		if len(questions) == 0 {
			a.trace.keyboardMessage(name, instruction)
			return nil, nil
		}
		a.traceChallenge(name, questions, echos)
		round := newKeyboardRound(questions, echos)
		asksLoginPassword := round.asksLoginPassword(answeredQuestions)
		passwordRejected := asksLoginPassword && stored.password.noteAsked()
		typedPasswordRetried := asksLoginPassword && typedPassword
		totpRejected := round.asksAnyTOTP() && stored.totp.noteAsked()
		for index, question := range questions {
			if !round.asksTOTP[index] || stored.totp.wasOffered() {
				continue
			}
			if code, found := stored.totp.take(question); found {
				round.answer(index, code)
				a.observeCredential(target, CredentialTOTPUsed, round.echoed(index))
				continue
			}
			a.observeCredential(target, CredentialTOTPUnavailable, round.echoed(index))
		}
		if totpRejected && isNonInteractive(prompt) {
			a.trace.say(connectionlog.Detailed, "保存済みTOTPが拒否されました。")
		} else if totpRejected {
			a.trace.say(connectionlog.Detailed, "保存済みTOTPが拒否されました。認証コードの入力を求めます。")
		}
		if index := round.storedPasswordQuestion(); index >= 0 {
			if password, found := stored.password.take(); found {
				round.answer(index, password)
				answeredQuestions[askingLine(questions[index])] = true
			}
		}
		a.trace.say(connectionlog.Detailed, "keyboard-interactive：保存済みの認証情報で%d件、入力で%d件に応答します。",
			countAnswered(round.answered), len(round.answered)-countAnswered(round.answered))
		if allAnswered(round.answered) {
			return round.answers, nil
		}
		context := "Authentication for " + authenticationTarget(target)
		if totpRejected {
			context = "Saved verification code was rejected.\r\n" + context
		}
		if passwordRejected {
			context = "Saved password was rejected.\r\n" + context
		} else if typedPasswordRetried {
			a.trace.say(connectionlog.Detailed, "入力したパスワードが拒否されました。もう一度入力を求めます。")
			context = typedPasswordRejected + "\r\n" + context
		} else if (asksLoginPassword || round.storedPasswordQuestion() >= 0) && stored.password.isStopped() {
			a.trace.say(connectionlog.Detailed, "接続先の設定が変わったため、保存済みパスワードを使いません。パスワードの入力を求めます。")
			context = storedPasswordStopped + "\r\n" + context
		}
		challenge := keyboardChallenge{
			context: context, name: name, instruction: instruction, questions: questions, echos: echos,
		}
		answers, err := answerKeyboardChallenge(prompt, challenge, challengeAnswers{values: round.answers, answered: round.answered})
		if err == nil {
			if password, typed := round.typedPassword(answers); typed {
				a.typedPasswords.note(target, password)
				typedPassword = true
			}
			// 期限切れのパスワードを変えた接続では、通ったパスワードは、もう使えない前のものである。
			if password, chosen := round.newPassword(answers); chosen {
				a.typedPasswords.note(target, password)
			}
		}
		return answers, stored.explainUnanswered(err)
	}
}

// keyboardRound は、keyboard-interactive の1回の問いと、保存済みの値で答えた結果である。
type keyboardRound struct {
	questions []string
	echos     []bool
	answers   []string
	answered  []bool
	// asksTOTP は、質問がTOTPを尋ねているか。保存済みTOTPで答えたかとは別に持つ。
	// 拒否されたあとや保存が無いときも、TOTPの質問であることは変わらない。
	asksTOTP []bool
}

func newKeyboardRound(questions []string, echos []bool) keyboardRound {
	round := keyboardRound{
		questions: questions,
		echos:     echos,
		answers:   make([]string, len(questions)),
		answered:  make([]bool, len(questions)),
		asksTOTP:  make([]bool, len(questions)),
	}
	for index, question := range questions {
		round.asksTOTP[index] = totp.MatchesPrompt(question)
	}
	return round
}

func (round keyboardRound) answer(index int, value string) {
	round.answers[index] = value
	round.answered[index] = true
}

// asksLoginPassword は、ログインのパスワードを尋ねているかを返す。送ったあとなら、送ったものは断られている。
//
// answered は、ログインのパスワードで答えた問いである。パスワードと名乗らない問いは、前に答えた問いがまた出たとき
// だけ当てはまる。
func (round keyboardRound) asksLoginPassword(answered map[string]bool) bool {
	for index, question := range round.questions {
		if !round.hidden(index) || round.asksTOTP[index] {
			continue
		}
		if asksForLoginPassword(question) || answered[askingLine(question)] {
			return true
		}
	}
	return false
}

func (round keyboardRound) asksAnyTOTP() bool {
	for _, asks := range round.asksTOTP {
		if asks {
			return true
		}
	}
	return false
}

func (round keyboardRound) echoed(index int) bool {
	return index < len(round.echos) && round.echos[index]
}

func (round keyboardRound) hidden(index int) bool {
	return index < len(round.echos) && !round.echos[index]
}

// storedPasswordQuestion は、保存済みのアカウントパスワードで答えてよい質問の
// 位置を返す。無ければ -1 を返す。
//
// TOTPの質問には、保存済みTOTPが拒否されたあとでも、無かったときでも、
// パスワードを答えない。答えればアカウントのパスワードが別の用途の欄へ送られ、
// 正しい保存値まで拒否されたように見える。
func (round keyboardRound) storedPasswordQuestion() int {
	// A combined password+OTP challenge is common. Only after an explicit OTP
	// question has been recognised do we release a saved password to the one
	// remaining, strictly named Password question. This keeps the previous
	// multi-question refusal for arbitrary challenges.
	if anyAnswered(round.answered) {
		passwordIndex := -1
		for index, question := range round.questions {
			if round.answered[index] || !round.hidden(index) || !isPasswordQuestion(question) {
				continue
			}
			if passwordIndex != -1 {
				return -1
			}
			passwordIndex = index
		}
		return passwordIndex
	}
	if round.hasOneHiddenNonTOTPQuestion() && !asksForNewPassword(round.questions[0]) {
		return 0
	}
	return -1
}

// typedPassword は、ユーザーが打った答えのうち、アカウントのパスワードと言える値を返す。
//
// 「パスワード」と名乗る、画面に出さない問いが、まだ答えていないものの中にひとつだけあるときに
// 限る。保存済みのパスワードを出すときより狭いのは、名乗らない問い（「Enter PIN:」など）への
// 答えは一度きりのコードかもしれず、保存すると次の接続で使えない値を送るからである。
func (round keyboardRound) typedPassword(answers []string) (string, bool) {
	password, found := "", false
	for index, question := range round.questions {
		if round.answered[index] || !round.hidden(index) || round.asksTOTP[index] || !isPasswordQuestion(question) {
			continue
		}
		if found {
			return "", false
		}
		password, found = answers[index], true
	}
	return password, found
}

// newPassword は、ユーザーが打った答えのうち、期限切れのパスワードの代わりに決めた値を返す。打ち直しを求める問いも
// 含めて最後の値を返す。打ち直しが合わなければ、サーバーはまた尋ねるか、認証を断る。
func (round keyboardRound) newPassword(answers []string) (string, bool) {
	password, found := "", false
	for index, question := range round.questions {
		if round.hidden(index) && !round.asksTOTP[index] && asksForNewPassword(question) {
			password, found = answers[index], true
		}
	}
	return password, found
}

// hasOneHiddenNonTOTPQuestion は、問いがひとつで、画面に出さず、TOTPでもないかを返す。
// 普通の Linux が keyboard-interactive でパスワードを聞く形である。
func (round keyboardRound) hasOneHiddenNonTOTPQuestion() bool {
	return len(round.questions) == 1 && len(round.echos) == 1 && round.hidden(0) && !round.asksTOTP[0]
}

// traceChallenge は、サーバーが出した keyboard-interactive の問いを接続ログに書く。
//
// 問いの文はサーバーが書いたものなので、ターミナルへ出す前に制御文字を落とす。
// 保存済みの認証情報で答えた問いはユーザーの画面に出ないため、何を聞かれて
// いたかを知る手段はこの行だけである。
func (a Auth) traceChallenge(name string, questions []string, echos []bool) {
	if !a.trace.enabled(connectionlog.Full) {
		return
	}
	if name != "" {
		a.trace.say(connectionlog.Full, "keyboard-interactiveの名前：%s", terminal.DisplayText(name, maxChallengeTextRunes))
	}
	for index, question := range questions {
		echoed := index < len(echos) && echos[index]
		a.trace.say(connectionlog.Full, "keyboard-interactiveのプロンプト%d/%d：%s（入力表示：%s）",
			index+1, len(questions), terminal.DisplayText(question, maxChallengeTextRunes),
			map[bool]string{true: "あり", false: "なし"}[echoed])
	}
}

func countAnswered(answered []bool) int {
	count := 0
	for _, ok := range answered {
		if ok {
			count++
		}
	}
	return count
}

func allAnswered(answered []bool) bool {
	for _, ok := range answered {
		if !ok {
			return false
		}
	}
	return true
}

func anyAnswered(answered []bool) bool {
	for _, ok := range answered {
		if ok {
			return true
		}
	}
	return false
}

func isPasswordQuestion(question string) bool {
	question = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(question), ":"))
	return strings.EqualFold(question, "password") || question == "パスワード"
}

// maxChallengeTextRunes bounds each keyboard-interactive name, instruction and
// question before it is written to the terminal.
const maxChallengeTextRunes = 1024

// keyboardChallenge は、サーバーが出した keyboard-interactive の問いひとそろいと、
// その前に置くこちらの説明（context）である。
type keyboardChallenge struct {
	context, name, instruction string
	questions                  []string
	echos                      []bool
}

// challengeAnswers は、問いごとの答えと、保存済みの認証情報ですでに答えたかである。
type challengeAnswers struct {
	values   []string
	answered []bool
}

// answerKeyboardChallenge は、まだ答えていない問いをユーザーに尋ね、答えを返す。
func answerKeyboardChallenge(prompt Prompter, challenge keyboardChallenge, answers challengeAnswers) ([]string, error) {
	// name と instruction は、サーバーがユーザーへ向けて書いた文である。捨てると
	// 「何を応答すればよいか」がそのユーザーに届かない。最初の未回答の問いの前に置く。
	// ただしターミナルへそのまま書く文なので、OpenSSH の vis() と同じく制御文字は落とす。
	preamble := strings.TrimSpace(strings.TrimSpace(challenge.context) + "\r\n" +
		terminal.DisplayText(challenge.name, maxChallengeTextRunes) + "\r\n" +
		terminal.DisplayText(challenge.instruction, maxChallengeTextRunes))
	preambleShown := false
	for index, question := range challenge.questions {
		if index < len(answers.answered) && answers.answered[index] {
			continue
		}
		ask := prompt.Secret
		if index < len(challenge.echos) && challenge.echos[index] {
			ask = prompt.Line
		}
		question = terminal.DisplayText(question, maxChallengeTextRunes)
		if !preambleShown && preamble != "" {
			question = preamble + "\r\n" + question
			preambleShown = true
		}
		answer, err := ask(question)
		if err != nil {
			return nil, err
		}
		answers.values[index] = answer
	}
	return answers.values, nil
}

func authenticationTarget(target Target) string {
	where := target.User + "@" + target.Address()
	if target.Alias != "" && target.Alias != target.HostName {
		where += " (" + target.Alias + ")"
	}
	return where
}
