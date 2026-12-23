package sshclient

import "sshc/internal/terminal"

// forwardProblemSentence は、転送を開けなかった理由の、接続ログの文である。画面の一覧（web の forwardProblem.ts）と
// 同じ文にする。
var forwardProblemSentence = map[string]string{
	terminal.ForwardProblemAddressInUse:     "ローカルのポートはすでに使われています。",
	terminal.ForwardProblemPermissionDenied: "ローカルのポートを開く権限がありません。",
	terminal.ForwardProblemRemoteDenied: "SSHサーバーが待ち受けを拒否しました。" +
		"接続先のポートの使用状況と、sshdのAllowTcpForwardingとPermitListenを確認してください。",
	terminal.ForwardProblemRemoteTimeout: "SSHサーバーの応答待ちが時間切れになり、SSH接続を終了しました。再接続後にやり直してください。",
}

// describeListenFailure は、転送を開けなかった理由を接続ログの文にする。理由の語だけでは何が起きたか分からない失敗は、
// 元の文を返す。
func describeListenFailure(problem string, err error) string {
	if sentence, known := forwardProblemSentence[problem]; known {
		return sentence
	}
	return err.Error()
}

// ListenProblem は、ローカルで待ち受けを開けなかった理由を terminal.ForwardProblem*
// の語にする。OS ごとにエラーの値が違うので、判定は addressInUse と
// listenNotPermitted に分けてある。
func ListenProblem(err error) string {
	switch {
	case addressInUse(err):
		return terminal.ForwardProblemAddressInUse
	case listenNotPermitted(err):
		return terminal.ForwardProblemPermissionDenied
	default:
		return terminal.ForwardProblemFailed
	}
}
