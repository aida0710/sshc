package vt

import (
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"
)

// ED 1（CSI 1 J）は、画面の頭からカーソルのマスまでを消す。カーソルの行の、カーソルより右は残す。上流は、カーソルの
// 行をすべて消す。
func TestErasingFromTheTopToTheCursorKeepsTheRestOfItsRow(t *testing.T) {
	e := NewSnapshotEmulator(20, 3)
	writeAll(t, e, "first\r\nsecond row\r\nthird\x1b[2;3H\x1b[1J")
	checkScreen(t, e, shownScreen{rows: []string{"", "   ond row", "third"}, cursorX: 2, cursorY: 1})
}

// 右端で折り返しを待っているときの EL（CSI K）と ED（CSI J）は、xterm.js と同じに、右端のマスの字を消さず、
// 待ちも続ける。待っている間のカーソルは右端のマスの外にあり、そこから右には何も無い。色付きの出力
// （grep --color など）は色を戻すたびに EL を出すので、行が右端でちょうど終わると、その行の最後の字が消えていた。
func TestErasingFromTheCursorWhileWaitingToWrapKeepsTheLastColumn(t *testing.T) {
	a := func(count int) string { return strings.Repeat("a", count) }
	wide, narrow := a(38)+"日", a(40)
	// ED は、カーソルの行より下の行を消す。
	below := "\x1b[3;1Hbelow\x1b[1;1H"
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"EL after a narrow character": {
			output: narrow + "\x1b[Kx",
			want:   shownScreen{rows: []string{narrow, "x", ""}, cursorX: 1, cursorY: 1},
		},
		"EL after a wide character": {
			output: wide + "\x1b[Kx",
			want:   shownScreen{rows: []string{wide, "x", ""}, cursorX: 1, cursorY: 1},
		},
		"EL after a coloured word, as grep prints it": {
			output: a(35) + "\x1b[01;31m\x1b[Kmatch\x1b[m\x1b[K\r\nnext",
			want:   shownScreen{rows: []string{a(35) + "match", "next", ""}, cursorX: 4, cursorY: 1},
		},
		"ED after a narrow character": {
			output: below + narrow + "\x1b[Jx",
			want:   shownScreen{rows: []string{narrow, "x", ""}, cursorX: 1, cursorY: 1},
		},
		"ED after a wide character": {
			output: below + wide + "\x1b[Jx",
			want:   shownScreen{rows: []string{wide, "x", ""}, cursorX: 1, cursorY: 1},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(40, 3)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}

// ECH・EL・ED で半分だけ消した幅2の字は、xterm.js（BufferLine の replaceCells）と同じに、残った半分も消したマス
// （そのときの背景色の空白）にする。上流は、残った半分を、消える字の見た目の空白にする。
func TestTheHalfOfAWideCharacterLeftByErasingIsErasedToo(t *testing.T) {
	const onTheLeftHalf, onTheRightHalf = "\x1b[1;1H", "\x1b[1;2H"
	for name, test := range map[string]struct {
		erase string
		left  int
	}{
		"ECH on the left half":   {erase: onTheLeftHalf + "\x1b[X", left: 1},
		"ECH on the right half":  {erase: onTheRightHalf + "\x1b[X", left: 0},
		"EL 0 on the right half": {erase: onTheRightHalf + "\x1b[K", left: 0},
		"EL 1 on the left half":  {erase: onTheLeftHalf + "\x1b[1K", left: 1},
		"ED 0 on the right half": {erase: onTheRightHalf + "\x1b[J", left: 0},
		"ED 1 on the left half":  {erase: onTheLeftHalf + "\x1b[1J", left: 1},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(10, 2)
			writeAll(t, e, "\x1b[41m語\x1b[44m"+test.erase)
			cell := e.CellAt(test.left, 0)
			if cell == nil || cell.Content != " " || cell.Width != 1 || cell.Style.Bg != ansi.Blue {
				t.Fatalf("column %d is %+v, want it erased in the background of the time", test.left, cell)
			}
		})
	}
}
