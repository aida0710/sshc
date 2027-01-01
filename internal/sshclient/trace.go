package sshclient

import (
	"context"
	"fmt"
	"io"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/ssh"

	"sshc/internal/connectionlog"
	"sshc/internal/terminal"
)

// 接続の途中経過を、ターミナルそのものへ書く。
//
// 接続失敗または切断の診断は `ssh -v` と同様にターミナルの stderr へ出力する。
//
// 既定は無言である。毎回この量が流れると、シェルの最初の一画面が
// 押し流されるため、必要な場合だけ verbosity を上げる。

// MaxVerbosity は、接続ログの設定（Dialer.Verbosity）で受け付ける上限である。
// 設定の検証はここを見る。
const MaxVerbosity = int(connectionlog.Full)

// tracer は、設定された level 以下の診断だけを書き出す。ゼロ値は出力しない。
type tracer struct {
	level  connectionlog.Level
	writer io.Writer
	// clock は掛かった時間を測る。テストが時計を止められるようにしてある。
	clock    func() time.Time
	progress func(terminal.ConnectionProgress)
	// announced は、announceOnce で出した行である。
	announced map[string]bool
}

// now は現在時刻を返す。nil の tracer でも呼び出せる。
func (t *tracer) now() time.Time {
	if t == nil || t.clock == nil {
		return time.Now()
	}
	return t.clock()
}

func newTracer(level connectionlog.Level, writer io.Writer) *tracer {
	if writer != nil {
		writer = &traceOutput{writer: writer}
	}
	return &tracer{level: level, writer: writer, clock: time.Now, announced: map[string]bool{}}
}

// writingTo は、同じ深さの行を writer へ書く tracer を返す。
func (t *tracer) writingTo(writer io.Writer) *tracer {
	if t == nil {
		return nil
	}
	redirected := *t
	redirected.writer = writer
	return &redirected
}

// keepalive can write while a remote command is producing stderr. Share this
// writer at the stream boundary so callers do not need a concurrent io.Writer.
type traceOutput struct {
	mutex  sync.Mutex
	writer io.Writer
}

func (output *traceOutput) Write(contents []byte) (int, error) {
	output.mutex.Lock()
	defer output.mutex.Unlock()
	return output.writer.Write(contents)
}

// linePrefix は、接続ログの各行の頭に置く印である。
//
// 深さを行ごとに付けるのは、OpenSSH の debug1:／debug2:／debug3: と同じ
// 理由である。読む側は、その行がどの設定で出たかを行だけで判別でき、
// `debug2` で grep すれば深さ 2 の行だけを拾える。深さの印が無い `[sshc]` は、
// 設定に関係なく出る行（ProxyCommand の実行、再接続の通知、サーバーの banner）である。
func linePrefix(level connectionlog.Level) string {
	return connectionlog.Mark(connectionlog.Notice) + connectionlog.Mark(level) + " "
}

// say は、その level が求められていれば 1 行書く。
//
// ターミナルは行末にCRLFを要る。生の\nだけを送ると、次の行が前の行の右端から
// 始まる。先頭にもCRLFを置くと、連続する診断の間が毎回空行になる。
func (t *tracer) say(level connectionlog.Level, format string, args ...any) {
	if t == nil || t.writer == nil || level > t.level {
		return
	}
	t.writeLines(linePrefix(level), fmt.Sprintf(format, args...))
}

// announce は、verbosity に関係なく 1 行表示する（ProxyCommand の実行、VPN ルートの
// 時間のかかる段階など）。
func (t *tracer) announce(format string, args ...any) {
	if t == nil || t.writer == nil {
		return
	}
	t.writeLines(connectionlog.Mark(connectionlog.Notice)+" ", fmt.Sprintf(format, args...))
}

// announceOnce は、この接続でまだ出していない行だけを announce で出す。踏み台と接続先で同じ鍵を使うときなど、
// 同じことをホップの数だけ言わない。ホップは順につなぐので、ロックは要らない。
func (t *tracer) announceOnce(line string) {
	if t == nil || t.announced[line] {
		return
	}
	t.announced[line] = true
	t.announce("%s", line)
}

// announceAtInfo は、OpenSSH が LogLevel INFO（既定）で出す行を、verbosity に関係なく書く。LogLevel が INFO より
// 静かな接続先では OpenSSH も出さないので、接続ログが求められているときだけ書く。
func (t *tracer) announceAtInfo(target Target, format string, args ...any) {
	if target.LogLevelBelowInfo {
		t.say(connectionlog.Brief, format, args...)
		return
	}
	t.announce(format, args...)
}

// writeLines は、text を行ごとに、印を付けて CRLF で終えて書く。
//
// 失敗の詳細（docker build の出力など）は複数行のことがある。改行を LF のまま
// ターミナルへ送ると行頭へ戻らず、次の行が前の行の右端から始まって階段状に崩れる。
// 行ごとに印も付けるので、どの行も接続ログの行だと分かる。
func (t *tracer) writeLines(prefix, text string) {
	for _, line := range strings.Split(strings.TrimRight(text, "\r\n"), "\n") {
		_, _ = io.WriteString(t.writer, prefix+strings.TrimRight(line, "\r")+"\r\n")
	}
}

// サーバーの banner をどこまでターミナルに出すか。
//
// banner は人が読むための文であり、一画面に収まらないものは案内ではない。
// 上限が無いと、サーバーが送る任意長の文をそのままターミナルへ流すことになる。
const (
	maxBannerLines     = 40
	maxBannerLineRunes = 256
)

// banner は、認証の前にサーバーが送った文言を出す。
//
// 接続の途中経過ではなく、利用の条件などをユーザーへ伝えるサーバーの文なので、OpenSSH と同じく
// verbosity に関係なく出す。サーバーが書いたものなので、行ごとに制御文字を落としてから出す。
func (t *tracer) banner(target Target, message string) {
	lines := serverTextLines(message, maxBannerLineRunes)
	if len(lines) == 0 {
		return
	}
	t.announceAtInfo(target, "サーバーのバナー：")
	for _, line := range lines {
		t.announceAtInfo(target, "  %s", line)
	}
}

// keyboardMessage は、keyboard-interactive でサーバーが問いを付けずに送ったメッセージを出す。
//
// PAM を使う sshd は、認証を断った理由（アカウントのロックなど）をこの形で送る。出さないと、正しいパスワードを
// 断られた理由が分からない。OpenSSH 10.3 以降の ssh と同じく、LogLevel にも verbosity にも関係なく出す（10.2 までは
// LogLevel ERROR などで隠れる）。
func (t *tracer) keyboardMessage(name, instruction string) {
	lines := append(serverTextLines(name, maxChallengeTextRunes), serverTextLines(instruction, maxChallengeTextRunes)...)
	if len(lines) == 0 {
		return
	}
	t.announce("サーバーからのメッセージ：")
	for _, line := range lines {
		t.announce("  %s", line)
	}
}

// serverTextLines は、サーバーが書いた文を、ターミナルへ出せる行に分ける。制御文字は改行も落とすので、行に分けてから
// 落とす。文が空なら nil を返す。
func serverTextLines(text string, maximumRunes int) []string {
	if strings.TrimSpace(text) == "" {
		return nil
	}
	lines := strings.Split(strings.TrimRight(text, "\r\n"), "\n")
	if len(lines) > maxBannerLines {
		lines = lines[:maxBannerLines]
	}
	for index, line := range lines {
		lines[index] = terminal.DisplayText(line, maximumRunes)
	}
	return lines
}

// since は、始まりからの経過を返す。診断の水準にかかわらず同じ値を返す。
func (t *tracer) since(start time.Time) time.Duration { return t.now().Sub(start) }

// enabled は、この level の診断が有効かを返す。
func (t *tracer) enabled(level connectionlog.Level) bool {
	return t != nil && t.writer != nil && level <= t.level
}

// logWriter は、この tracer を connectionlog の書き先として見せる。VPN ルートの
// ように、この package の外で輸送を用意する部品が、同じ接続ログへ書くために使う。
type logWriter struct{ trace *tracer }

func (writer logWriter) Enabled(level connectionlog.Level) bool {
	return writer.trace.enabled(level)
}

func (writer logWriter) Write(level connectionlog.Level, message string) {
	if level == connectionlog.Notice {
		writer.trace.announce("%s", message)
		return
	}
	writer.trace.say(level, "%s", message)
}

// withLog は、この tracer を書き先に足した ctx を返す。
func (t *tracer) withLog(ctx context.Context) context.Context {
	return connectionlog.With(ctx, logWriter{trace: t})
}

func (t *tracer) stage(phase string, target Target, hop, hops int) {
	if t == nil || t.progress == nil {
		return
	}
	t.progress(terminal.ConnectionProgress{
		Phase: phase, Alias: target.Alias, HostName: target.HostName,
		User: target.User, Hop: hop, Hops: hops,
	})
}

// checkingHostKey は、この段の接続がホスト鍵を確かめている段階に入ったことを知らせる。受け取った
// 鍵も添える。known_hosts に無い鍵をユーザーに尋ねるとき、画面がその鍵を示せるようにするためである。
func (t *tracer) checkingHostKey(target Target, hop, hops int, key ssh.PublicKey) {
	if t == nil || t.progress == nil {
		return
	}
	t.progress(terminal.ConnectionProgress{
		Phase: terminal.ConnectionHostKey, Alias: target.Alias, HostName: target.HostName,
		User: target.User, Hop: hop, Hops: hops,
		HostKey: &terminal.OfferedHostKey{Type: key.Type(), Fingerprint: ssh.FingerprintSHA256(key)},
	})
}

// describeKey は、鍵を種類と SHA256 のフィンガープリントで言う。
//
// `ssh -v` が鍵を言うときと同じ形である。フィンガープリントがあれば、ユーザーは
// `ssh-keygen -lf` の出力や known_hosts の行と突き合わせられる。
func describeKey(key ssh.PublicKey) string {
	return key.Type() + " " + ssh.FingerprintSHA256(key)
}
