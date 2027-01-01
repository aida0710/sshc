package textencoding

import (
	"errors"
	"unicode/utf8"

	"golang.org/x/text/transform"
)

// substituteCharacter は、接続先の文字コードで表せない文字の代わりに送る文字である。
// 「?」はシェルではどの1文字にも一致するので、`rm`のようなコマンドの対象が変わりうる。
// 「〓」は日本語の組版で表せない字の代わりに使われてきた字で、対応する3つの文字コードの
// どれでも送れ、シェルでの意味を持たない。
const substituteCharacter = "〓"

// encodableForms は、Unicode で別の文字になっている同じ字を、japanese のエンコーダーが送れる側へ
// 写す。デコーダーが返すのは送れる側なので、画面からコピーした字は通り、OS の日本語入力が
// 出す側だけが通らない。
var encodableForms = map[rune]string{
	'\u301c': "\uff5e", // 波ダッシュ
	'\u2212': "\uff0d", // マイナス
	'\u2014': "\u2015", // ダッシュ
	'\u2016': "\u2225", // 双柱
	'\u00a2': "\uffe0", // セント
	'\u00a3': "\uffe1", // ポンド
	'\u00ac': "\uffe2", // 否定
}

// unsupportedCharacterError は、x/text のエンコーダーが、文字コードに無い文字で返すエラーの形で
// ある。型は公開されていないので、x/text 自身と同じくメソッドで見分ける。
type unsupportedCharacterError interface {
	error
	Replacement() byte
}

// substitutingEncoder は、接続先の文字コードに無い文字を、送れる文字に置き換えて変換を続ける。
// x/text のエンコーダーはその文字でエラーを返し、transform.Reader は一度エラーを返すと二度と
// 読まないので、1文字で以後の入力がすべて届かなくなる。
type substitutingEncoder struct {
	transform.Transformer
}

func (encoder substitutingEncoder) Transform(dst, src []byte, atEOF bool) (nDst, nSrc int, err error) {
	for {
		written, read, encodeErr := encoder.Transformer.Transform(dst[nDst:], src[nSrc:], atEOF)
		nDst += written
		nSrc += read
		var unsupported unsupportedCharacterError
		if !errors.As(encodeErr, &unsupported) {
			return nDst, nSrc, encodeErr
		}
		// 正しくない UTF-8 のバイトも同じエラーになる。DecodeRune はその長さを1と返す。
		character, size := utf8.DecodeRune(src[nSrc:])
		written, _, err = encoder.Transformer.Transform(dst[nDst:], []byte(substituteFor(character)), false)
		nDst += written
		if err != nil {
			// dst が足りない。character は読み終えたことにせず、次の呼び出しで置き換え直す。
			return nDst, nSrc, err
		}
		nSrc += size
	}
}

// substituteFor は、文字コードに無い character の代わりに送る文字を返す。返す文字はどれも
// JIS X 0208 にあり、対応する3つの文字コードで送れる。
func substituteFor(character rune) string {
	if form, ok := encodableForms[character]; ok {
		return form
	}
	return substituteCharacter
}
