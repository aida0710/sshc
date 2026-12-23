package sshclient

import "errors"

// abortRememberingPrompter は、ユーザーが問いを打ち切ったことを、ハンドシェイクが終わるまで覚える Prompter である。
//
// x/crypto/ssh は、認証方式が失敗した理由を見ずに次の方式へ進む。打ち切ったことを覚えていないと、残りの方式と鍵の数
// だけ、また尋ねることになる。覚えたあとは、尋ねずに打ち切りを返す。
type abortRememberingPrompter struct {
	prompter Prompter
	aborted  bool
}

func (p *abortRememberingPrompter) Line(prompt string) (string, error) {
	return askUnlessAborted(p, func() (string, error) { return p.prompter.Line(prompt) })
}

func (p *abortRememberingPrompter) Secret(prompt string) (string, error) {
	return askUnlessAborted(p, func() (string, error) { return p.prompter.Secret(prompt) })
}

func (p *abortRememberingPrompter) Confirm(prompt string) (bool, error) {
	return askUnlessAborted(p, func() (bool, error) { return p.prompter.Confirm(prompt) })
}

func askUnlessAborted[Answer any](p *abortRememberingPrompter, ask func() (Answer, error)) (Answer, error) {
	if p.aborted {
		var none Answer
		return none, ErrPromptAborted
	}
	answer, err := ask()
	p.aborted = errors.Is(err, ErrPromptAborted)
	return answer, err
}
