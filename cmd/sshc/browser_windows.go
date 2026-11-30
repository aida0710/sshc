//go:build windows

package main

import "strings"

// cmdSafeURLPunctuation は、sshc が開く URL（http://127.0.0.1:<ポート>/#bootstrap=<base64url>）に現れる記号で、
// cmd.exe がコマンドラインで特別に読まないものである。
const cmdSafeURLPunctuation = ":/#=-._~"

// browserCommand は、cmd 経由で start を呼ぶ。start は実行可能ファイルではなく cmd の組み込みである。
//
// cmd.exe はコマンドライン全体を読み、& | ^ " % ! ( ) や空白を、コマンドの区切りや展開として扱う。Go は
// 空白の無い引数を引用符で囲まないので、そうした文字を含む URL は渡さない。開かなくても、URL は
// 既に出力してあり、手で開ける。
func browserCommand(url string) (string, []string) {
	if strings.IndexFunc(url, isNotCmdSafeURLCharacter) >= 0 {
		return "", nil
	}
	return "cmd", []string{"/c", "start", "", url}
}

func isNotCmdSafeURLCharacter(character rune) bool {
	isLetterOrDigit := 'a' <= character && character <= 'z' || 'A' <= character && character <= 'Z' ||
		'0' <= character && character <= '9'
	return !isLetterOrDigit && !strings.ContainsRune(cmdSafeURLPunctuation, character)
}
