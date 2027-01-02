package httpserver

import (
	"errors"

	"sshc/internal/snippets"
)

// unresolvedTargetRefusal は、err が接続先の設定を解決できない失敗なら、ターミナルで接続したときと同じ code と、
// どの接続先かを返す。Detail には接続名だけを入れる。解決の失敗の文には、ユーザーが書いた ProxyCommand などが入りうる。
func unresolvedTargetRefusal(err error) (problemPayload, bool) {
	var unresolved *snippets.UnresolvedTarget
	if !errors.As(err, &unresolved) {
		return problemPayload{}, false
	}
	code, known := connectProblem(unresolved)
	return problemPayload{Code: code, Detail: unresolved.Alias}, known
}

// snippetRefusal は、スニペットか変数の値を受け取れない応答を、code に理由と場所を添えて組み立てる。Field は変数の値の
// パス（inputs.<変数の名前>）、Detail は、保存済みの自動実行が理由のときの接続先である。
func snippetRefusal(code string, err error) problemPayload {
	payload := problemPayload{Code: code}
	var refusal *snippets.Refusal
	if !errors.As(err, &refusal) {
		return payload
	}
	payload.Reason = string(refusal.Reason)
	payload.Limit = refusal.Limit
	payload.Detail = refusal.StartupAlias
	if refusal.Variable != "" {
		payload.Field = snippets.InputFieldPrefix + refusal.Variable
	}
	return payload
}
