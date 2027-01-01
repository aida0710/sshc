package localterminal

import (
	"unicode/utf16"
	"unicode/utf8"
)

// maxUnitsPerRead は、1 回に読む UTF-16 の単位の数の上限である。Windows の ReadConsole は、
// およそ 16,000 を超える読み取りに失敗するので、それより十分小さくする。
const maxUnitsPerRead = 4096

// utf16Reader は、UTF-16 の入力を UTF-8 で読む io.Reader である。どの文字も入力の終わりとして
// 扱わない。終わりは readUnits のエラーだけが知らせる。
type utf16Reader struct {
	// readUnits は、units の先頭から読み込み、読んだ数を返す。units は空にならない。
	readUnits func(units []uint16) (int, error)
	// pending は、UTF-8 にしたが、まだ渡していないバイトである。
	pending []byte
	// highSurrogate は、前の読み取りの最後にあった、サロゲートペアの前半である。無ければ 0。
	highSurrogate rune
}

func (reader *utf16Reader) Read(buffer []byte) (int, error) {
	if len(buffer) == 0 {
		return 0, nil
	}
	// 1 単位も読まずに戻ることがある（コンソールの Ctrl+Break、サロゲートペアの前半だけを
	// 読んだとき）。入力は終わっていないので、渡せるバイトができるまで読む。
	for len(reader.pending) == 0 {
		units := make([]uint16, min(len(buffer), maxUnitsPerRead))
		count, err := reader.readUnits(units)
		if err != nil {
			return 0, err
		}
		reader.pending = reader.decode(units[:count])
	}
	copied := copy(buffer, reader.pending)
	reader.pending = reader.pending[copied:]
	return copied, nil
}

// decode は units を UTF-8 にする。最後がサロゲートペアの前半なら、次の decode まで覚えておく。
// 組にならないサロゲートは U+FFFD にする。
func (reader *utf16Reader) decode(units []uint16) []byte {
	decoded := make([]byte, 0, len(units)*utf8.UTFMax)
	for _, unit := range units {
		char := rune(unit)
		if reader.highSurrogate != 0 {
			paired := utf16.DecodeRune(reader.highSurrogate, char)
			reader.highSurrogate = 0
			decoded = utf8.AppendRune(decoded, paired)
			if paired != utf8.RuneError {
				continue
			}
		}
		if isHighSurrogate(char) {
			reader.highSurrogate = char
			continue
		}
		decoded = utf8.AppendRune(decoded, char)
	}
	return decoded
}

// isHighSurrogate は、char が UTF-16 のサロゲートペアの前半かを返す。
func isHighSurrogate(char rune) bool { return char >= 0xd800 && char <= 0xdbff }
