package config

import "strings"

// syntaxErrorOf は、どのキーワードでも OpenSSH が設定全体を読まずに止まる書き方の誤りがある行の、診断コードと、書かれた
// とおりのキーワードを返す。誤りが無ければ、コードは空である。
//
// キーワードごとの値の誤り（数でない Port など）は見ない。readconf.c と同じ検査をもう1つ持つと、OpenSSH のバージョンが
// 進んだときに、読める行を誤りと言うことになる。
func syntaxErrorOf(line Line) (code, keyword string) {
	switch line.Kind {
	case LineUnstructured:
		// キーワードがあって構造にできないのは、引用が閉じない行だけである（parseLine）。
		if start, end := keywordSpan(line.Text); end > start && !skippedForQuoteInKeyword(line.Text[end:]) {
			return DiagnosticUnclosedQuote, line.Text[start:end]
		}
	case LineDirective:
		// 引数の無い Include には、専用の診断（DiagnosticIncludeEmpty）がある。
		if len(line.Arguments) == 0 && !EqualKeyword(line.Keyword, "Include") {
			return DiagnosticDirectiveWithoutArgument, line.Keyword
		}
	}
	return "", ""
}

// skippedForQuoteInKeyword は、キーワードのすぐ後ろが rest である行を、OpenSSH が何も言わずに読み飛ばすかを返す。
// キーワードに空白を置かずに続く '"' はキーワードの引用で、閉じる '"' が無いと、OpenSSH はキーワードを読めずに次の行へ
// 進む（misc.c の strdelim）。
func skippedForQuoteInKeyword(rest string) bool {
	return strings.HasPrefix(rest, `"`) && strings.Count(rest, `"`) == 1
}
