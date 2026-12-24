package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。出力を、ブラウザと同じに、バイトから字にデコードして
// からパーサーに渡す。上流のパーサーはバイトのまま読むので、OSC の中の "✳" の2バイト目（0x9C）を C1 の ST と読んで
// 文字列を終え、Claude Code のタイトル「✳ Claude Code」の残りを画面に書く。

import (
	"bytes"
	"unicode/utf8"

	"github.com/charmbracelet/x/ansi"
	"github.com/charmbracelet/x/ansi/parser"
)

// firstPrintableAfterC1 は、C1 の制御文字（U+0080〜U+009F）の次の字である。
const firstPrintableAfterC1 = 0xA0

// heldSTByte は、OSC の中の字にある 0x9C の代わりに、パーサーに渡すバイトである。パーサーは 0x9C を、字の途中でも
// ST と読む。0xFF は UTF-8 に現れないので、OSC を受け取るときに 0x9C へ戻せる（withSTBytes）。
const heldSTByte = 0xFF

// readByte は、出力の1バイトを読む。
func (e *SnapshotEmulator) readByte(b byte) {
	if len(e.partialCharacter) == 0 && b < utf8.RuneSelf {
		e.parser.Advance(b)
		return
	}
	// partialCharacter は、続きが来れば字になるバイトだけを持つ。続かないバイトが来たら、持っていたバイトを置き換えの
	// 字1つにして、来たバイトを読み直す。ブラウザの TextDecoder も同じに数える。
	e.partialCharacter = append(e.partialCharacter, b)
	if !utf8.FullRune(e.partialCharacter) {
		return
	}
	character, size := utf8.DecodeRune(e.partialCharacter)
	cutOff := size == 1 && len(e.partialCharacter) > 1
	e.partialCharacter = e.partialCharacter[:0]
	e.readCharacter(character)
	if cutOff {
		e.readByte(b)
	}
}

// readCharacter は、ASCII でない字を読む。ブラウザのターミナルと同じに、C1 の制御文字は捨てる
// （web/src/terminal/output.ts）。字を持てないシーケンスの途中に来た字は、シーケンスごと捨てる。
func (e *SnapshotEmulator) readCharacter(r rune) {
	if r < firstPrintableAfterC1 {
		return
	}
	switch e.parser.State() {
	case parser.GroundState:
		e.print(r)
	case parser.OscStringState:
		for _, b := range utf8.AppendRune(nil, r) {
			if b == ansi.ST {
				b = heldSTByte
			}
			e.parser.Advance(b)
		}
	case parser.DcsStringState, parser.ApcStringState:
		// どちらも、エミュレーターは中身を使わない。上流のパーサーは、途中のバイトで文字列を終えることがあるので渡さない。
	default:
		e.parser.Advance(ansi.CAN)
	}
}

// withSTBytes は、パーサーが集めた OSC の中身 data の、heldSTByte にしておいたバイトを戻す。
func withSTBytes(data []byte) []byte {
	return bytes.ReplaceAll(data, []byte{heldSTByte}, []byte{ansi.ST})
}
