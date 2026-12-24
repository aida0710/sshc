package vt

import (
	"testing"

	"github.com/charmbracelet/x/ansi"
)

// Claude Code のタイトルの "✳" は、UTF-8 の2バイト目が 0x9C である。バイトのまま読むと、C1 の ST（文字列の終わり）に
// 見え、タイトルの残りが画面に出る。
func TestATitleWithACharacterHoldingTheByteOfSTStaysOffTheScreen(t *testing.T) {
	const title = "✳ Claude Code"
	for name, terminator := range map[string]string{"BEL": "\a", "ST": "\x1b\\"} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(20, 1)
			writeAll(t, e, "$ \x1b]0;"+title+terminator+"ls")
			checkScreen(t, e, shownScreen{rows: []string{"$ ls"}, cursorX: 4})
			if e.title != title {
				t.Fatalf("title = %q, want %q", e.title, title)
			}
		})
	}
}

// ASCII でない字の UTF-8 のバイトは、どの文字列の中でも制御文字ではない。
func TestCharactersInAControlStringStayOffTheScreen(t *testing.T) {
	for name, output := range map[string]string{
		"OSC": "\x1b]7;file://r100/srv/日本✳\a",
		"DCS": "\x1bP1$r日本✳\x1b\\",
		"APC": "\x1b_G日本✳\x1b\\",
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(20, 1)
			writeAll(t, e, "a"+output+"b")
			checkScreen(t, e, shownScreen{rows: []string{"ab"}, cursorX: 2})
		})
	}
}

// リンク先に ASCII でない字があっても、リンクはそのまま残り、スナップショットに書かれる。
func TestALinkKeepsTheCharactersOfItsURL(t *testing.T) {
	const url = "file://r100/srv/日本✳.txt"
	e := NewSnapshotEmulator(20, 1)
	writeAll(t, e, ansi.SetHyperlink(url)+"open"+ansi.ResetHyperlink())
	if cell := e.CellAt(0, 0); cell == nil || cell.Link.URL != url {
		t.Fatalf("the first character is %+v, want it linked to %q", cell, url)
	}
}

// ブラウザは、出力を字にデコードしてから読む（web/src/terminal/output.ts）。UTF-8 にならないバイトは置き換えの字になり、
// C1 の制御文字（U+0080〜U+009F）は、字として届いても捨てる。
func TestOutputIsReadAsTheCharactersTheBrowserReads(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"C1 controls sent as characters are left out": {
			output: "a\u009b3Cb\u0085c", want: shownScreen{rows: []string{"a3Cbc"}, cursorX: 5},
		},
		"a C1 control does not end the string it is in": {
			output: "a\x1b]0;t\u009cb\ac\x1bPq\u009cd\x1b\\e", want: shownScreen{rows: []string{"ace"}, cursorX: 3},
		},
		"bytes that are not UTF-8 are not controls": {
			output: "a\x9b3Cb\x9d0;c\x90d", want: shownScreen{rows: []string{"a�3Cb�0;c�d"}, cursorX: 11},
		},
		"a byte that is not UTF-8 does not end a title": {
			output: "a\x1b]0;t\x9cb\ac", want: shownScreen{rows: []string{"ac"}, cursorX: 2},
		},
		"a character cut off leaves the sequence after it whole": {
			output: "a\xe2\x9c\x1b[2Cb", want: shownScreen{rows: []string{"a�  b"}, cursorX: 5},
		},
		"a character cut off leaves the character after it whole": {
			output: "a\xf0\x9f\x8e日\xe0\x80b", want: shownScreen{rows: []string{"a�日��b"}, cursorX: 7},
		},
		"a title cut off in a character ends where the program ended it": {
			output: "a\x1b]0;t\xe2\x9c\ab", want: shownScreen{rows: []string{"ab"}, cursorX: 2},
		},
		"a character drops the sequence that cannot hold it": {
			output: "a\x1b[3日b\x1b日c", want: shownScreen{rows: []string{"abc"}, cursorX: 3},
		},
	} {
		t.Run(name, func(t *testing.T) {
			if len(test.want.rows) == 1 {
				test.want.rows = append(test.want.rows, "")
			}
			whole := NewSnapshotEmulator(20, 2)
			writeAll(t, whole, test.output)
			checkScreen(t, whole, test.want)

			byteByByte := NewSnapshotEmulator(20, 2)
			for index := range len(test.output) {
				writeAll(t, byteByByte, test.output[index:index+1])
			}
			checkScreen(t, byteByByte, test.want)
		})
	}
}

// 字の途中では、まだ読み終えていない。流し直しをそこから始めると、残りのバイトが別の字になる。
func TestAnEmulatorInsideACharacterIsNotAtGround(t *testing.T) {
	e := NewSnapshotEmulator(20, 1)
	const character = "✳"
	for index := range len(character) - 1 {
		writeAll(t, e, character[index:index+1])
		if e.AtGround() {
			t.Fatalf("at ground after %d of the %d bytes of a character", index+1, len(character))
		}
	}
	writeAll(t, e, character[len(character)-1:])
	if !e.AtGround() {
		t.Fatal("not at ground after a whole character")
	}
}
