package sshclient

import (
	"context"
	"errors"
	"io"
	"net"
	"os"
	"slices"
	"strings"

	"golang.org/x/crypto/ssh"
)

// ConnectFailure は、接続できなかった理由の種類である。ユーザー向けの文（FailureSentence）と、
// 画面の一覧に出す短い語（HTTP の層が通信形式の語へ変える）を選ぶのに使う。
type ConnectFailure int

const (
	// ConnectFailureUnknown は、下のどれにも当たらない失敗である。
	ConnectFailureUnknown ConnectFailure = iota
	// ConnectFailureRefused は、接続先のポートが接続を断った。
	ConnectFailureRefused
	// ConnectFailureTimedOut は、接続先が時間内に応答しなかった。
	ConnectFailureTimedOut
	// ConnectFailureHostNotFound は、接続先の名前が DNS に無かった。
	ConnectFailureHostNotFound
	// ConnectFailureNoNetwork は、このマシンの回線が無い（ルートが無い、DNS サーバーに届かない）。自動再接続は、回線が戻る
	// まで、回数に数えずに待つ。
	//
	// systemd-resolved を使う Linux では、ドットの無い名前が見つからないときも、DNS サーバーに届かないときと同じ失敗に
	// なり、ここに入る。回線が切れたときと見分けられないので種類は分けず、文で HostName も確かめさせる。
	ConnectFailureNoNetwork
	// ConnectFailureHostUnreachable は、回線はあるが接続先まで届かない。
	ConnectFailureHostUnreachable
	// ConnectFailureClosed は、やり取りの途中で相手が接続を切った。
	ConnectFailureClosed
	// ConnectFailureClosedBeforeGreeting は、SSH サーバーの最初の行（SSH-2.0-…）を受け取る前に、相手が接続を切った。
	// SSH ではないポートへ接続したときと、sshd が接続を受け付けずに切ったとき（MaxStartups など）に起きる。
	ConnectFailureClosedBeforeGreeting
	// ConnectFailureForwardingProhibited は、踏み台が、次のホップへの TCP 転送を許可していない。
	ConnectFailureForwardingProhibited
)

// ErrClosedBeforeGreeting は、SSH サーバーの最初の行を受け取る前に、ハンドシェイクが終わったことを報告する。
var ErrClosedBeforeGreeting = errors.New("the connection closed before an SSH server answered; check the port number")

// ClassifyConnectFailure は、接続の失敗を種類に分ける。認証の拒否や設定の誤りのように、
// 回線の問題ではない失敗は ConnectFailureUnknown を返す。
func ClassifyConnectFailure(err error) ConnectFailure {
	if errors.Is(err, ErrAuthenticationRejected) || errors.Is(err, context.Canceled) {
		return ConnectFailureUnknown
	}
	// DNS の失敗も Timeout() を答えるので、タイムアウトより先に見る。
	var lookup *net.DNSError
	if errors.As(err, &lookup) {
		if lookup.IsNotFound {
			return ConnectFailureHostNotFound
		}
		// DNS サーバーに届かない。回線が切れたマシンの多くは、接続先が IP アドレスでなければ
		// ここで止まる。
		return ConnectFailureNoNetwork
	}
	var unopened *ssh.OpenChannelError
	switch {
	case errors.As(err, &unopened):
		return classifyUnopenedChannel(err, unopened)
	case timedOut(err):
		return ConnectFailureTimedOut
	case connectionRefused(err):
		return ConnectFailureRefused
	case networkUnreachable(err):
		return ConnectFailureNoNetwork
	case hostUnreachable(err):
		return ConnectFailureHostUnreachable
	case errors.Is(err, ErrClosedBeforeGreeting):
		return ConnectFailureClosedBeforeGreeting
	case connectionCut(err):
		return ConnectFailureClosed
	}
	return ConnectFailureUnknown
}

// timedOut は、時間内に応答が無かったかを返す。net の失敗の多くは Timeout() だけで答える。
func timedOut(err error) bool {
	var timeout interface{ Timeout() bool }
	return errors.Is(err, context.DeadlineExceeded) || errors.Is(err, os.ErrDeadlineExceeded) || connectionTimedOut(err) ||
		(errors.As(err, &timeout) && timeout.Timeout())
}

// classifyUnopenedChannel は、サーバーがチャンネルを開かなかった失敗を種類に分ける。
func classifyUnopenedChannel(err error, unopened *ssh.OpenChannelError) ConnectFailure {
	// OpenSSH は、AllowTcpForwarding と PermitOpen で断るときに Prohibited を返す。セッションのチャンネルを断られた
	// ときも Prohibited になりうるので、踏み台の転送だったときに限る。
	var beyondJumpHost *BeyondJumpHostError
	if unopened.Reason == ssh.Prohibited && errors.As(err, &beyondJumpHost) {
		return ConnectFailureForwardingProhibited
	}
	return classifyJumpHostAnswer(unopened.Message)
}

// unresolvedNameAnswers は、踏み台が次のホップの名前を解決できなかったときの文の一部である。OpenSSH は
// getaddrinfo の文（gai_strerror）をそのまま返すので、踏み台の C ライブラリで変わる。
var unresolvedNameAnswers = []string{
	"name or service", "in name resolution", "no address associated", // glibc
	"name does not resolve", "name has no usable address", // musl、FreeBSD
	"nodename nor servname", "hostname nor servname", // macOS、BSD
	"could not resolve",
}

// classifyJumpHostAnswer は、ProxyJump のホップが次のホップへ接続できなかったときの文を種類に
// 分ける。文は OpenSSH が返す strerror か gai_strerror なので、この文でしか見分けられない。
func classifyJumpHostAnswer(answer string) ConnectFailure {
	lower := strings.ToLower(answer)
	switch {
	case strings.Contains(lower, "refused"):
		return ConnectFailureRefused
	case strings.Contains(lower, "timed out"):
		return ConnectFailureTimedOut
	case strings.Contains(lower, "no route"), strings.Contains(lower, "unreachable"):
		return ConnectFailureHostUnreachable
	case slices.ContainsFunc(unresolvedNameAnswers, func(answer string) bool { return strings.Contains(lower, answer) }):
		return ConnectFailureHostNotFound
	}
	return ConnectFailureUnknown
}

// connectionCut は、やり取りの途中で相手が接続を切ったかを返す。サーバーが SSH_MSG_DISCONNECT を
// 送って切ったときも含む。
func connectionCut(err error) bool {
	return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || connectionReset(err) ||
		strings.Contains(err.Error(), disconnectText)
}

// failureSentence は、理由の種類ごとのユーザー向けの文である。
var failureSentence = map[ConnectFailure]string{
	ConnectFailureRefused:              "接続を拒否されました。SSHサーバーの稼働状況とポート番号を確認してください。",
	ConnectFailureTimedOut:             "接続先から応答がありません。接続先の電源とネットワーク、ファイアウォールを確認してください。",
	ConnectFailureHostNotFound:         "接続先のホスト名を名前解決できません。HostNameを確認してください。",
	ConnectFailureNoNetwork:            "接続先のホスト名を名前解決できないか、ネットワークに接続できません。HostNameとネットワーク接続を確認してください。",
	ConnectFailureHostUnreachable:      "接続先に到達できません。ネットワークと接続先の電源を確認してください。",
	ConnectFailureClosed:               "接続先が接続を切断しました。接続先のSSHサーバーの状態を確認してください。",
	ConnectFailureClosedBeforeGreeting: "SSHサーバーの応答を受け取る前に切断されました。ポート番号と、接続先のSSHサーバーの状態を確認してください。",
}

// typedFailureSentence は、この package の型で分かる失敗の文である。上から順に見る。
var typedFailureSentence = []struct {
	err      error
	sentence string
}{
	{ErrHostKeyDeclined, "ホスト鍵を受け入れなかったため、接続しませんでした。"},
	{ErrHostKeyUnknown, "このホスト鍵はknown_hostsにありません。フィンガープリントを確認して登録してから、接続し直してください。"},
	{ErrHostKeyChanged, "ホスト鍵が変更されています。保存済みの鍵と今回の鍵を確認してから、再接続してください。"},
	{ErrHostKeyRevoked, "ホスト鍵は失効済みとして登録されているため接続できません。"},
	{ErrRevokedHostKeysUnreadable, "RevokedHostKeysのファイルを読み込めないため接続できません。ファイルの場所と形式を確認してください。"},
	{ErrHostKeyChangedDuringRekey, "接続の途中でホスト鍵が変わったため、接続を切断しました。"},
	{ErrNoIdentity, "利用できる秘密鍵またはssh-agentの鍵がありません。"},
	{ErrNoAuthMethod, "この接続で利用できる認証方式がありません。"},
	{ErrPromptAborted, "認証を中止しました。"},
	{ErrRemoteCommandToken, "RemoteCommandに使用できないトークンがあります。%そのものは%%と書いてください。"},
}

// selfExplainedFailure は、理由と直し方を自分の文で言う失敗である（KnownHostsSymlinkError、identityFailure、
// NoUsableAlgorithmError など）。
type selfExplainedFailure interface {
	error
	sentence() string
}

// FailureSentence は、接続の失敗を、画面のターミナルに出す日本語の文にする。元の英語の文は
// 接続ログの「詳しく」から出す（Dialer.failSession）。分からない失敗は、元の文を添えて返す。
func FailureSentence(err error) string {
	var jump *JumpHostError
	if errors.As(err, &jump) {
		return jump.sentence()
	}
	var explained *ExplainedError
	if errors.As(err, &explained) {
		return explained.Sentence
	}
	var failure selfExplainedFailure
	if errors.As(err, &failure) {
		return failure.sentence()
	}
	if errors.Is(err, ErrAuthenticationRejected) {
		return authenticationFailedSentence
	}
	for _, typed := range typedFailureSentence {
		if errors.Is(err, typed.err) {
			return typed.sentence
		}
	}
	if sentence, known := failureSentence[ClassifyConnectFailure(err)]; known {
		return sentence
	}
	return "接続できませんでした：" + err.Error()
}
