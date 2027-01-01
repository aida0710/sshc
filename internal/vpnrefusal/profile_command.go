package vpnrefusal

import (
	"runtime"

	"sshc/internal/platform/shellquote"
)

// 断った理由の文に添える CLI のコマンドを、ターミナルへそのまま貼り付けられる形にする。
//
// 文を作る sshcエンジンと、貼り付けて動かす CLI は同じマシンで動くので、このマシンの
// シェルに合わせて引用する。

// ProfileCommand は、プロファイル name に action（logs、edit など）を行う CLI の
// コマンドを返す。空白や記号を含む名前は引用符で囲む。
func ProfileCommand(action, name string) string {
	return "sshc vpn " + action + " " + shellWord(runtime.GOOS, name)
}

// shellWord は、name を goos のシェルが1語と読む形にする。英数字と `.`、`-`、`_` だけの
// 名前は、どのシェルでもそのまま1語になるので、そのまま返す。
func shellWord(goos, name string) string {
	if isPlainWord(name) {
		return name
	}
	return shellquote.Quote(goos, name)
}

func isPlainWord(name string) bool {
	if name == "" {
		return false
	}
	for _, character := range name {
		if !isPlainCharacter(character) {
			return false
		}
	}
	return true
}

func isPlainCharacter(character rune) bool {
	return character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z' ||
		character >= '0' && character <= '9' || character == '.' || character == '-' || character == '_'
}
