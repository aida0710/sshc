package main

import (
	"sshc/internal/randomid"
	"sshc/internal/terminal"
)

// terminalSelfSelector は、セッションの ID の代わりに書いて、このコマンドを実行したセッションを指す語である。
// ID は16進なので、どの ID とも重ならない。
const terminalSelfSelector = "self"

// multiplexerVariables は、tmux と screen が中のシェルに置く変数である。
var multiplexerVariables = []string{"TMUX", "STY"}

// ownTerminalSessionID は、このコマンドを実行したセッションの ID を返す。
//
// tmux と screen の中では断る。中のシェルは、サーバーを始めたときの環境を継ぎ続けるので、別のセッションから
// つなぎ直すと、変数が別のセッションを指したままになる。違うセッションの名前を変えたり閉じたりするより、
// 分からないと答えるほうがよい。
func ownTerminalSessionID(variable func(string) string) (string, error) {
	for _, name := range multiplexerVariables {
		if variable(name) != "" {
			return "", errTerminalSelfUnknown
		}
	}
	id := variable(terminal.SessionIDVariable)
	if !randomid.IsID(id) {
		return "", errTerminalSelfUnknown
	}
	return id, nil
}
