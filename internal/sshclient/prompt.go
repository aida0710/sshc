package sshclient

import (
	"context"
	"errors"
	"io"
	"strings"
	"sync"
	"unicode/utf8"
)

// ErrPromptAborted は、ユーザーが問いに応答せずに打ち切ったことを報告する。
var ErrPromptAborted = errors.New("the prompt was cancelled")

// ErrPromptUnavailable は、ユーザーへ質問できない接続で追加の入力が必要になった
// ことを報告する。保存済みの認証情報はこのエラーより先に試される。
var ErrPromptUnavailable = errors.New("authentication requires user input, but this operation is non-interactive")

// Prompter は、接続の途中でユーザーに尋ねる手段である。
//
// 尋ねることは 4 つある。未知のホスト鍵を受け入れるか、鍵のパスフレーズ、
// パスワード、keyboard-interactive の質問。仕組みを 4 つ作らない。
// どれも「ターミナルへ書いて、ターミナルから読む」という同じことである。
type Prompter interface {
	// Line は打った文字が見える問い。
	Line(prompt string) (string, error)
	// Secret は値の代わりに1文字ずつ伏せ字を表示する問い。
	Secret(prompt string) (string, error)
	// Confirm は yes か no を求める。
	Confirm(prompt string) (bool, error)
}

// nonInteractivePrompter は、保存済みの認証情報を対話接続と同じ認証の処理へ
// 通しつつ、追加質問だけを拒否する。nil を渡すと newHandshakeAuthentication が password と
// keyboard-interactive 自体を除外し、vault に保存済みの結果まで使えなくなる。
type nonInteractivePrompter struct{}

func (nonInteractivePrompter) Line(string) (string, error) {
	return "", ErrPromptUnavailable
}

func (nonInteractivePrompter) Secret(string) (string, error) {
	return "", ErrPromptUnavailable
}

func (nonInteractivePrompter) Confirm(string) (bool, error) {
	return false, ErrPromptUnavailable
}

var noPrompt Prompter = nonInteractivePrompter{}

// hostKeyQuestionPrompter は、known_hosts に無いホスト鍵を受け入れるかだけを尋ね、認証の
// 入力は尋ねない。ターミナルの無い接続（SFTP のタブ）で、接続を見ている人が画面のボタンで鍵に
// 答えられるときに使う。認証は nonInteractivePrompter と同じく保存済みの認証情報だけで行う。
type hostKeyQuestionPrompter struct {
	confirm func(question string) (bool, error)
}

func (hostKeyQuestionPrompter) Line(string) (string, error) {
	return "", ErrPromptUnavailable
}

func (hostKeyQuestionPrompter) Secret(string) (string, error) {
	return "", ErrPromptUnavailable
}

func (p hostKeyQuestionPrompter) Confirm(question string) (bool, error) {
	return p.confirm(question)
}

// isNonInteractive は、保存済みの認証情報だけを使い、ユーザーへは尋ねない接続かを返す。
// ホスト鍵だけを尋ねる接続も、認証については尋ねない。
func isNonInteractive(prompt Prompter) bool {
	switch prompt.(type) {
	case nonInteractivePrompter, hostKeyQuestionPrompter:
		return true
	}
	return false
}

// StreamPrompter は、ターミナルのストリームへ問いを出す。
//
// ターミナルは raw モードである（xterm.js はローカルエコーを持たない）。だから
// 見える問いのエコーはこちらが書く。シークレットの問いでは値の代わりに伏せ字を
// 書く。結果をターミナルへ書き戻さないのは、それが画面にもスクロールバックにも
// 残るからである。
type StreamPrompter struct {
	Out io.Writer
	In  io.Reader
	// begin と end は、非同期SSH sessionが通常入力と認証回答を区別するための
	// 内部hookである。公開Prompterのユーザーは設定しなくてよい。confirmation は、
	// yes/no の問い（Confirm）のときだけその問いの文で、ほかの問いでは空である。
	begin func(confirmation string)
	end   func(confirmation string)
}

type promptEcho uint8

const (
	promptEchoVisible promptEcho = iota
	promptEchoMasked
)

func (p StreamPrompter) Line(prompt string) (string, error) {
	return p.read(prompt, promptEchoVisible, "")
}

func (p StreamPrompter) Secret(prompt string) (string, error) {
	return p.read(prompt, promptEchoMasked, "")
}

// Confirm は yes か no だけを受ける。
//
// OpenSSH と同じで、y も Enter も結果にならない。ホスト鍵を受け入れるかどうかは
// 打ち間違いで通ってよい問いではない。
func (p StreamPrompter) Confirm(prompt string) (bool, error) {
	// 問い直すときは文を書き直さないが、答えを待っている問いは同じである。
	question := prompt
	for attempt := 0; attempt < maxConfirmAttempts; attempt++ {
		answer, err := p.read(prompt, promptEchoVisible, question)
		if err != nil {
			return false, err
		}
		switch strings.ToLower(strings.TrimSpace(answer)) {
		case "yes":
			return true, nil
		case "no":
			return false, nil
		}
		if _, err := io.WriteString(p.Out, "Please type 'yes' or 'no': "); err != nil {
			return false, err
		}
		prompt = ""
	}
	return false, ErrPromptAborted
}

// maxConfirmAttempts は、同じ問いを繰り返す回数の上限である。上限が無いと、
// 応答しないクライアントがこの接続の goroutine を永久に保持する。
const maxConfirmAttempts = 3

// maxAnswer は、ひとつの結果の長さの上限である。
const maxAnswer = 1024

func (p StreamPrompter) read(prompt string, echo promptEcho, confirmation string) (string, error) {
	if p.begin != nil {
		p.begin(confirmation)
	}
	if p.end != nil {
		defer p.end(confirmation)
	}
	if prompt != "" {
		if _, err := io.WriteString(p.Out, prompt); err != nil {
			return "", err
		}
	}

	var answer []byte
	defer func() { clear(answer) }()
	displayedRunes := 0
	buffer := make([]byte, 1)
	for {
		read, err := p.In.Read(buffer)
		if read == 0 {
			if err == nil {
				continue
			}
			if errors.Is(err, io.EOF) {
				return "", ErrPromptAborted
			}
			return "", err
		}
		switch character := buffer[0]; character {
		case '\r', '\n':
			// ブラウザのターミナルは Enter を CR で送る。両方を行末として扱う。
			if _, err := io.WriteString(p.Out, "\r\n"); err != nil {
				return "", err
			}
			return string(answer), nil
		case 0x03, 0x04:
			// Ctrl-C と Ctrl-D。応答せずに打ち切ったという事実である。
			if _, err := io.WriteString(p.Out, "\r\n"); err != nil {
				return "", err
			}
			return "", ErrPromptAborted
		case 0x7f, 0x08:
			if len(answer) == 0 {
				continue
			}
			answer = removeLastInputCharacter(answer)
			if echo == promptEchoVisible {
				if _, err := io.WriteString(p.Out, "\b \b"); err != nil {
					return "", err
				}
			} else if err := writeMaskedPromptFeedback(p.Out, answer, &displayedRunes); err != nil {
				return "", err
			}
		case 0x15: // Ctrl-U
			if len(answer) == 0 {
				continue
			}
			removed := utf8.RuneCount(answer)
			clear(answer)
			answer = answer[:0]
			if echo == promptEchoVisible {
				if _, err := io.WriteString(p.Out, strings.Repeat("\b \b", removed)); err != nil {
					return "", err
				}
			} else if err := writeMaskedPromptFeedback(p.Out, answer, &displayedRunes); err != nil {
				return "", err
			}
		default:
			if character < 0x20 || len(answer) >= maxAnswer {
				continue
			}
			answer = append(answer, character)
			if echo == promptEchoVisible {
				if _, err := p.Out.Write(buffer); err != nil {
					return "", err
				}
			} else if err := writeMaskedPromptFeedback(p.Out, answer, &displayedRunes); err != nil {
				return "", err
			}
		}
		if err != nil && !errors.Is(err, io.EOF) {
			return "", err
		}
	}
}

func removeLastInputCharacter(answer []byte) []byte {
	if !utf8.Valid(answer) {
		answer[len(answer)-1] = 0
		return answer[:len(answer)-1]
	}
	_, size := utf8.DecodeLastRune(answer)
	clear(answer[len(answer)-size:])
	return answer[:len(answer)-size]
}

func writeMaskedPromptFeedback(output io.Writer, answer []byte, displayedRunes *int) error {
	// UTF-8は複数回のReadで届くため、ひとつのRuneが揃うまで表示数を変えない。
	if !utf8.Valid(answer) {
		return nil
	}
	next := utf8.RuneCount(answer)
	switch {
	case next > *displayedRunes:
		if _, err := io.WriteString(output, strings.Repeat("*", next-*displayedRunes)); err != nil {
			return err
		}
	case next < *displayedRunes:
		if _, err := io.WriteString(output, strings.Repeat("\b \b", *displayedRunes-next)); err != nil {
			return err
		}
	}
	*displayedRunes = next
	return nil
}

// InputBuffer は、ターミナルから届いたバイト列を、認証の問いかリモートのシェルが読むまで溜める。
//
// io.Pipe ではない。あれは書き込みが読み取りを待つ。問いが出ていない間に
// 打たれた文字で WebSocket の読み手が止まり、その接続全体が固まる。ここは
// 書き込みが決して待たない。その代わり、溜める量に上限を置く。シェルが使えるようになる前は
// 打鍵だけを想定した小さい上限（MaxBufferedInput）、そのあとは貼り付けも入る上限
// （maxShellInputBacklog）である。
type InputBuffer struct {
	mutex  sync.Mutex
	ready  *sync.Cond
	data   []byte
	closed bool
	// gatedはSSHのReady前だけ有効にする。認証promptが待っている間の回答だけを
	// 受け付け、通常の打鍵を新しいshellへ持ち越さない。
	gated   bool
	usable  bool
	prompts int
	// confirmation は、いま答えを待っている yes/no の問い（StreamPrompter.Confirm）の文である。
	// 待っていなければ空。画面のボタンからの答え（answerConfirmation）は、この問いにだけ渡す。
	confirmation string
}

// MaxBufferedInput は、シェルが使えるようになる前に溜める量の上限である。WriteExact が1回に書ける長さと、
// 書く前に空くのを待つ量も、これで決まる。
const MaxBufferedInput = 4 << 10

// maxShellInputBacklog は、使えるようになったシェルがまだ読んでいない入力を溜める量の上限である。大きな貼り付けは
// 続けて届くので、遅い接続では貼り付けのほぼ全体が溜まる。人が貼り付ける文に足り、応答しない接続先のために
// メモリを使い続けない量にする。
const maxShellInputBacklog = 16 << 20

// errShellInputBacklogFull は、リモートのシェルが入力を読まないまま、溜める量が上限に達したことを表す。
var errShellInputBacklogFull = errors.New("the remote shell is not reading its input and the input buffer is full")

func NewInputBuffer() *InputBuffer {
	buffer := &InputBuffer{}
	buffer.ready = sync.NewCond(&buffer.mutex)
	return buffer
}

// Write は決して待たない。シェルが使えるようになったあとは、p の全部を溜めるか、上限を超えるなら何も溜めずに
// エラーを返す。貼り付けの途中だけが届くと、切れた行がコマンドとして動きうる。使えるようになる前は、
// 上限を超えたぶんを捨てる。
func (b *InputBuffer) Write(p []byte) (int, error) {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	if b.closed {
		return 0, io.ErrClosedPipe
	}
	if b.usable {
		if len(b.data)+len(p) > maxShellInputBacklog {
			return 0, errShellInputBacklogFull
		}
		b.enqueue(p)
		return len(p), nil
	}
	if b.gated && b.prompts == 0 {
		// ターミナルのwriterは入力を再送できないため、拒否ではなく消費済みとして捨てる。
		return len(p), nil
	}
	if room := MaxBufferedInput - len(b.data); room > 0 {
		b.enqueue(p[:min(room, len(p))])
	}
	// 捨てた分も書けたことにする。書き手はターミナルの入力であり、溢れたことを
	// 伝える先が無い。伝えられるのはこの接続が固まることだけである。
	return len(p), nil
}

// enqueue は、p を溜めて読み手を起こす。呼び出し側が mutex を持つ。
//
// append に伸ばさせない。append は古い配列をそのまま手放すので、まだ読まれていないパスワードが
// そこに残る。
func (b *InputBuffer) enqueue(p []byte) {
	held := len(b.data)
	needed := held + len(p)
	if needed > maxShellInputBacklog {
		// Write と WriteExact は上限までしか渡さないので、ここには来ない。確保する大きさが上限の中に
		// あることを、呼び出し側の約束に頼らずに、計算した値で確かめる。
		return
	}
	if needed > cap(b.data) {
		// 続けて届く貼り付けのたびに全体を写さないよう、溜まっている分の倍は確保する。
		capacity := needed + held
		if capacity > 2*maxShellInputBacklog {
			return
		}
		grown := make([]byte, held, capacity)
		copy(grown, b.data)
		clear(b.data)
		b.data = grown
	}
	b.data = append(b.data, p...)
	b.ready.Broadcast()
}

// WriteExact は、p の全部が MaxBufferedInput に収まるまで空きを待ち、1つのロックの中で溜める。一斉送信が使う。
// Write は待たないので、シェルが前の入力を読み終えていないときに、送れたかを確かめられない。
func (b *InputBuffer) WriteExact(ctx context.Context, p []byte) error {
	if len(p) == 0 {
		return nil
	}
	if len(p) > MaxBufferedInput {
		return errors.New("ssh input frame exceeds the exact-input buffer")
	}
	stop := context.AfterFunc(ctx, func() {
		b.mutex.Lock()
		b.ready.Broadcast()
		b.mutex.Unlock()
	})
	defer stop()

	b.mutex.Lock()
	defer b.mutex.Unlock()
	for MaxBufferedInput-len(b.data) < len(p) && !b.closed && ctx.Err() == nil {
		b.ready.Wait()
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if b.closed {
		return io.ErrClosedPipe
	}
	b.enqueue(p)
	return nil
}

// enablePromptGateは、このbufferを非同期SSH handshake用にする。
func (b *InputBuffer) enablePromptGate() {
	b.mutex.Lock()
	b.gated = true
	b.mutex.Unlock()
}

func (b *InputBuffer) beginPrompt(confirmation string) {
	b.mutex.Lock()
	b.prompts++
	if confirmation != "" {
		b.confirmation = confirmation
	}
	b.mutex.Unlock()
}

func (b *InputBuffer) endPrompt(confirmation string) {
	b.mutex.Lock()
	if b.prompts > 0 {
		b.prompts--
	}
	if confirmation != "" && b.confirmation == confirmation {
		b.confirmation = ""
	}
	b.mutex.Unlock()
}

// openConfirmation は、答えを待っている yes/no の問いの文を返す。待っていなければ空。
func (b *InputBuffer) openConfirmation() string {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	if b.closed || b.usable {
		return ""
	}
	return b.confirmation
}

// answerConfirmation は、about を含む yes/no の問いが答えを待っていれば、yes か no を答えて
// true を返す。待っていなければ何も書かずに false を返す。
//
// 問いを確かめるのと書くのを同じロックの中でするのは、そのあいだに問いが閉じると、答えが
// 次の問い（パスワードなど）や、つながったあとのシェルへ入るからである。シェルへ入った yes は
// コマンドとして動く。打ちかけの文字は、先に送る Ctrl-U で消える（StreamPrompter.read）。
func (b *InputBuffer) answerConfirmation(about string, accept bool) bool {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	if b.closed || b.usable || b.confirmation == "" || about == "" || !strings.Contains(b.confirmation, about) {
		return false
	}
	answer := "no"
	if accept {
		answer = "yes"
	}
	b.enqueue([]byte("\x15" + answer + "\r"))
	return true
}

func (b *InputBuffer) markUsable() {
	b.mutex.Lock()
	b.usable = true
	b.ready.Broadcast()
	b.mutex.Unlock()
}

func (b *InputBuffer) awaitingPrompt() bool {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	return !b.closed && !b.usable && b.prompts > 0
}

// Read は、バイトが来るか閉じられるまで待つ。
func (b *InputBuffer) Read(p []byte) (int, error) {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	for len(b.data) == 0 {
		if b.closed {
			return 0, io.EOF
		}
		b.ready.Wait()
	}
	read := copy(p, b.data)
	// 読み終えた分は消す。再スライスだけでは裏配列にパスワードが残る。
	clear(b.data[:read])
	b.data = b.data[read:]
	if len(b.data) == 0 {
		// 大きな貼り付けのために確保した配列を、セッションが終わるまで持ち続けない。
		b.data = nil
	}
	b.ready.Broadcast()
	return read, nil
}

// Close は、待っている読み手を EOF で起動する。
func (b *InputBuffer) Close() error {
	b.mutex.Lock()
	defer b.mutex.Unlock()
	b.closed = true
	b.ready.Broadcast()
	return nil
}
