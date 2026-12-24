package claudecode

import (
	"regexp"
	"strings"
)

// Claude Code は、入力欄に貼り付けられた長い文（4行以上など）を、打った文と見分けられるように、次の形で記録に書く
// （2.1.357 で確認）。番号は4桁の16進数で、始まりと終わりで同じである。
//
//	打った文
//
//	<pasted_content id="5a95">
//	貼り付けた文
//	</pasted_content id="5a95">
//
//	続けて打った文
//
// 始まりのタグの前の改行2つ、タグの行の改行、続く文の前の改行1つは、Claude Code が足したものである。ユーザーの文に
// ある同じ字は、タグと取り違えないように <\pasted_content と書く。

// pastedContentOpening は、貼り付けた文の始まりのタグである。順番待ちの文は、前の改行を落として書かれる。
var pastedContentOpening = regexp.MustCompile(`(?:^|\n\n)<pasted_content id="([0-9a-f]{4})">\n`)

// escapedPastedContentTag は、ユーザーの文にあった <pasted_content を Claude Code が書き換えた字である。
var escapedPastedContentTag = regexp.MustCompile(`(?i)<\\(\s*/?\s*pasted_content\b)`)

// promptText は、記録にある発言の文を、ユーザーが入力欄に書いたとおりに戻す。貼り付けた文が改行で終わっていたかは
// 記録から分からないので、続けて打った文は次の行に置く。
func promptText(recorded string) string {
	var text strings.Builder
	rest := recorded
	for {
		paste, found := firstPaste(rest)
		if !found {
			break
		}
		if text.Len() > 0 && paste.before == "" {
			// 貼り付けが続くときは、続けて打った文と同じに、次の行に置く。
			text.WriteString("\n")
		}
		text.WriteString(paste.before)
		text.WriteString(paste.content)
		rest = paste.after
	}
	text.WriteString(rest)
	return strings.TrimSpace(escapedPastedContentTag.ReplaceAllString(text.String(), "<$1"))
}

// pastedPart は、記録の文の中の、貼り付けた文1つと、その前後である。どれにもタグは入らない。
type pastedPart struct {
	before, content, after string
}

// firstPaste は、記録の文の最初の貼り付けを返す。始まりと終わりのタグが、Claude Code の書く形で揃っていなければ
// false。
func firstPaste(recorded string) (pastedPart, bool) {
	opening := pastedContentOpening.FindStringSubmatchIndex(recorded)
	if opening == nil {
		return pastedPart{}, false
	}
	// 改行で終わる文には、終わりのタグの前の改行を足さない。空行だけの貼り付けでも終わりのタグを見つけられるように、
	// 始まりのタグの行の改行から探す。
	content := recorded[opening[1]-len("\n"):]
	closingTag := "\n</pasted_content id=\"" + recorded[opening[2]:opening[3]] + "\">"
	content, after, closed := strings.Cut(content, closingTag)
	if !closed || (after != "" && !strings.HasPrefix(after, "\n")) {
		return pastedPart{}, false
	}
	return pastedPart{
		before: recorded[:opening[0]], content: strings.TrimPrefix(content, "\n"), after: strings.TrimPrefix(after, "\n"),
	}, true
}
