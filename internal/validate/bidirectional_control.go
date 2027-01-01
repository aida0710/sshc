package validate

import (
	"strings"
	"unicode"
)

// HasBidirectionalControl は、name に双方向制御文字（U+202E、U+2066 など）があるかを返す。
//
// 双方向制御文字は、ブラウザが描くときに、まわりの文字の並ぶ順を入れ替える。名前に入ると、名前が別の並びに
// 見えるだけでなく、名前を入れた文（「〜を削除しますか？」）の記号まで名前の途中に入って見える。
//
// 書式文字（一般カテゴリの Cf）を全部は見ない。ゼロ幅接合子（U+200D）も Cf で、いくつかの絵文字を1つに
// つなぐのに使うからである。画面の hasBidirectionalControl（web/src/ui/unicodeFormatCharacters.ts）と同じ集合を見る。
func HasBidirectionalControl(name string) bool {
	return strings.ContainsFunc(name, func(character rune) bool {
		return unicode.Is(unicode.Bidi_Control, character)
	})
}
