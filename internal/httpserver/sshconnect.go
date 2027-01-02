package httpserver

import (
	"errors"

	"sshc/internal/application"
	"sshc/internal/keys"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/vpn"
	"sshc/internal/vpnrefusal"
)

// problemVPNRouteDisconnected は、ユーザーが切断した VPN ルートのために、自動再接続を
// 止めたことを表す語である。VPN の操作が断るときの語と同じ語を使う。
const problemVPNRouteDisconnected = vpnrefusal.CodeRouteDisconnected

// reconnectStopNotice は、再接続を止めた理由のうち、既定の文（設定を直すよう促す）が
// 当てはまらないものについて、ターミナルへ書く文を返す。
func reconnectStopNotice(problem string) string {
	switch problem {
	case problemVPNRouteDisconnected:
		return "VPNルートが切断されたため、自動再接続を停止しました。"
	case "host_key_changed", "host_key_unknown", "host_key_declined":
		return "ホスト鍵を確認するまで、自動再接続を停止しました。"
	case "authentication_cancelled":
		return "認証を中止したため、自動再接続を停止しました。"
	case "authentication_rejected", "key_passphrase_required", "proxy_authentication_required":
		return "認証できなかったため、自動再接続を停止しました。"
	}
	return ""
}

// problemKnownHostsOutsideWorkspace は、UserKnownHostsFile が ~/.ssh の外を指すため、
// accept-new か no の接続で受け入れた鍵を保存できず、接続を失敗にしたことを表す語である。
const problemKnownHostsOutsideWorkspace = "known_hosts_outside_workspace"

// hostKeyProblem は、ホスト鍵を受け入れなかった理由と、受け入れた鍵を保存できなかった理由を
// 通信形式に変える。ターミナルと SFTP が同じ語を返し、画面は同じ文で伝える。
func hostKeyProblem(err error) (string, bool) {
	var symlinkedKnownHosts *sshclient.KnownHostsSymlinkError
	var knownHostsOutsideWorkspace *sshclient.KnownHostsOutsideWorkspaceError
	switch {
	case errors.As(err, &symlinkedKnownHosts):
		return problemKnownHostsSymlink, true
	case errors.As(err, &knownHostsOutsideWorkspace):
		return problemKnownHostsOutsideWorkspace, true
	case errors.Is(err, sshclient.ErrHostKeyDeclined):
		return "host_key_declined", true
	case errors.Is(err, sshclient.ErrHostKeyUnknown):
		return "host_key_unknown", true
	case errors.Is(err, sshclient.ErrHostKeyChanged):
		return "host_key_changed", true
	case errors.Is(err, sshclient.ErrHostKeyRevoked):
		return "host_key_revoked", true
	}
	return "", false
}

// ユーザーが直さなくても通るかもしれない接続の失敗の語。画面（web/src/terminal/sessions.ts）が
// 同じ語で文を選ぶ。
const (
	problemConnectRefused         = "connect_refused"
	problemConnectTimedOut        = "connect_timed_out"
	problemConnectHostNotFound    = "connect_host_not_found"
	problemConnectHostUnreachable = "connect_host_unreachable"
	problemConnectClosed          = "connect_closed"
	// problemConnectClosedBeforeGreeting は、SSH サーバーが名乗る前に接続が切れたことを表す。
	problemConnectClosedBeforeGreeting = "connect_closed_before_greeting"
	// problemConnectForwardingProhibited は、踏み台が次のホップへの転送を許可していないことを表す。
	problemConnectForwardingProhibited = "connect_forwarding_prohibited"
)

// connectFailureProblem は、接続の失敗の理由を通信形式に変える。分からない失敗は
// terminal.ProblemReconnectFailed にする。
func connectFailureProblem(err error) string {
	if code, known := knownConnectFailure(err); known {
		return code
	}
	return terminal.ProblemReconnectFailed
}

// knownConnectFailure は、接続の失敗の理由を通信形式に変える。理由が分からなければ false を返す。ターミナルの接続と
// ホスト鍵のスキャンが同じ語を返す。
func knownConnectFailure(err error) (string, bool) {
	switch sshclient.ClassifyConnectFailure(err) {
	case sshclient.ConnectFailureRefused:
		return problemConnectRefused, true
	case sshclient.ConnectFailureTimedOut:
		return problemConnectTimedOut, true
	case sshclient.ConnectFailureHostNotFound:
		return problemConnectHostNotFound, true
	case sshclient.ConnectFailureNoNetwork:
		return terminal.ProblemNoNetwork, true
	case sshclient.ConnectFailureHostUnreachable:
		return problemConnectHostUnreachable, true
	case sshclient.ConnectFailureClosed:
		return problemConnectClosed, true
	case sshclient.ConnectFailureClosedBeforeGreeting:
		return problemConnectClosedBeforeGreeting, true
	case sshclient.ConnectFailureForwardingProhibited:
		return problemConnectForwardingProhibited, true
	}
	return "", false
}

// unresolvedConnectionProblem は、設定から接続先を 1 つに決められない失敗（sshc が評価しない Match exec など、踏み台の階層の
// 上限、ホスト名が無い）を通信形式に変える。設定のファイルを読めない失敗は含まない。
func unresolvedConnectionProblem(err error) (string, bool) {
	var unresolvable *application.ErrUnresolvable
	switch {
	case errors.As(err, &unresolvable), errors.Is(err, sshclient.ErrNoHostName):
		return "alias_unresolvable", true
	case errors.Is(err, sshclient.ErrJumpDepth):
		return "jump_depth_exceeded", true
	}
	return "", false
}

// connectProblem は、接続を組み立てられなかった理由を通信形式に変える。
func connectProblem(err error) (string, bool) {
	if code, ok := hostKeyProblem(err); ok {
		return code, true
	}
	if code, ok := unresolvedConnectionProblem(err); ok {
		return code, true
	}
	switch {
	case errors.Is(err, sshclient.ErrNoAuthMethod):
		return "authentication_unavailable", true
	case errors.Is(err, sshclient.ErrAuthenticationRejected):
		return "authentication_rejected", true
	// 使える鍵が残らなかった失敗（ErrNoIdentity）のうち、パスフレーズが理由のものを先に見る。
	case errors.Is(err, keys.ErrPassphraseRequired), errors.Is(err, keys.ErrWrongPassphrase):
		return "key_passphrase_required", true
	case errors.Is(err, sshclient.ErrNoIdentity):
		return "identity_unavailable", true
	case errors.Is(err, sshclient.ErrProxyAuthenticationRequired):
		return "proxy_authentication_required", true
	case errors.Is(err, sshclient.ErrPromptAborted):
		return "authentication_cancelled", true
	case errors.Is(err, sshclient.ErrVPNWithProxyCommand),
		errors.Is(err, sshclient.ErrVPNThroughJump):
		// ルートの組み合わせが矛盾している。設定を直さない限り毎回同じ理由で断る。
		return "route_misconfigured", true
	}
	// ユーザーが切断した VPN ルートは、自動再接続では起動し直さない。
	if errors.Is(err, vpn.ErrRouteDisconnected) {
		return problemVPNRouteDisconnected, true
	}
	// VPN のルートを用意できない理由のうち、設定を直さない限り同じ理由で断られる
	// ものは、再接続を繰り返さない。理由の文は接続ログに出ている。
	if refusal, known := vpnrefusal.Of(err); known && refusal.RequiresAction() {
		return "vpn_route_refused", true
	}
	return "", false
}
