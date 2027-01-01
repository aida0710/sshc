// Package shellquote は、画面に表示するコマンドの引数を、ターミナルへそのまま貼り付けられる形に引用する。
package shellquote

import "strings"

// Quote は、text を goos のシェルが1語と読む形にする。引用の要らない text も囲むので、そのまま表示できるかは
// 呼び出し側が決める。
func Quote(goos, text string) string {
	if goos == "windows" {
		return quoteForWindows(text)
	}
	return quoteForPOSIX(text)
}

// quoteForPOSIX は、text を POSIX のシェルが1語と読む形にする。一重引用符の中では
// どの字も特別な意味を持たない。一重引用符そのものは、引用を閉じて `"'"` を挟み、
// 引用を開き直して書く。
func quoteForPOSIX(text string) string {
	return "'" + strings.ReplaceAll(text, "'", `'"'"'`) + "'"
}

// windowsExpandedInDoubleQuotes は、二重引用符の中でも特別な意味を持つ字である。
// PowerShell は `$` とバッククォートを展開し、cmd.exe は `%` を展開する。`"` は引用を閉じる。
const windowsExpandedInDoubleQuotes = "\"$`%"

// quoteForWindows は、text を PowerShell と cmd.exe が1語と読む形にする。
//
// 二重引用符は、PowerShell と cmd.exe のどちらでも空白を含む語を1語にする。pages の
// 案内（`sshc vpn up "研究室 VPN"`）もこの形である。二重引用符の中でも展開される字を
// 含むものは、PowerShell の一重引用符（中の字を展開しない。一重引用符は2つ重ねて書く）
// で囲む。cmd.exe は一重引用符を引用として扱わないので、この場合は Windows の既定の
// シェルである PowerShell へ貼り付ける前提になる。
func quoteForWindows(text string) string {
	if !strings.ContainsAny(text, windowsExpandedInDoubleQuotes) {
		return `"` + text + `"`
	}
	return "'" + strings.ReplaceAll(text, "'", "''") + "'"
}
