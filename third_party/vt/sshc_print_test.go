package vt

import (
	"slices"
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"
)

// shownRows は、画面の各行の字である。行末の空いたマスは除く。
func shownRows(e *SnapshotEmulator) []string {
	var rows []string
	for _, cells := range e.ShownCells() {
		rows = append(rows, strings.TrimRight(strings.Join(cells, ""), " "))
	}
	return rows
}

// shownScreen は、画面の各行の字（行末の空いたマスは除く）と、カーソルの位置である。
type shownScreen struct {
	rows             []string
	cursorX, cursorY int
}

func checkScreen(t *testing.T, e *SnapshotEmulator, want shownScreen) {
	t.Helper()
	if got := shownRows(e); !slices.Equal(got, want.rows) {
		t.Fatalf("screen = %q, want %q", got, want.rows)
	}
	if x, y := e.scr.CursorPosition(); x != want.cursorX || y != want.cursorY {
		t.Fatalf("cursor at (%d, %d), want (%d, %d)", x, y, want.cursorX, want.cursorY)
	}
}

// 右端の1桁に入らない幅2の字は、xterm.js と同じく、右端を空けて次の行の頭に書く。
func TestAWideCharacterThatDoesNotFitInTheLastColumnGoesToTheNextRow(t *testing.T) {
	for name, test := range map[string]struct {
		height int
		output string
		want   shownScreen
	}{
		"the second of two wide characters after 37 columns": {
			height: 3,
			output: strings.Repeat("a", 37) + "日本",
			want:   shownScreen{rows: []string{strings.Repeat("a", 37) + "日", "本", ""}, cursorX: 2, cursorY: 1},
		},
		"a wide character after 39 columns": {
			height: 3,
			output: strings.Repeat("a", 39) + "日x",
			want:   shownScreen{rows: []string{strings.Repeat("a", 39), "日x", ""}, cursorX: 3, cursorY: 1},
		},
		"on the bottom row the screen scrolls": {
			height: 2,
			output: "top\r\n" + strings.Repeat("a", 39) + "日",
			want:   shownScreen{rows: []string{strings.Repeat("a", 39), "日"}, cursorX: 2, cursorY: 1},
		},
		"in a coloured pen": {
			height: 3,
			output: "\x1b[41m" + strings.Repeat("a", 39) + "日\x1b[0m",
			want:   shownScreen{rows: []string{strings.Repeat("a", 39), "日", ""}, cursorX: 2, cursorY: 1},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(40, test.height)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}

// 右端の2桁をちょうど埋めた幅2の字のあとは、次の字を次の行に書く。次の字でその字を消さない。
func TestAWideCharacterThatFillsTheLastTwoColumnsWaitsToWrap(t *testing.T) {
	full := strings.Repeat("a", 38) + "日"
	for name, test := range map[string]struct {
		after string
		want  shownScreen
	}{
		"a narrow character comes next": {after: "x", want: shownScreen{rows: []string{full, "x", ""}, cursorX: 1, cursorY: 1}},
		"a wide character comes next":   {after: "本", want: shownScreen{rows: []string{full, "本", ""}, cursorX: 2, cursorY: 1}},
		"a line break comes next":       {after: "\r\nx", want: shownScreen{rows: []string{full, "x", ""}, cursorX: 1, cursorY: 1}},
		"the cursor moves before the next": {
			after: "\x1b[1;1Hx",
			want:  shownScreen{rows: []string{"x" + full[1:], "", ""}, cursorX: 1, cursorY: 0},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(40, 3)
			writeAll(t, e, full+test.after)
			checkScreen(t, e, test.want)
		})
	}
}

// 折り返し（DECAWM）を切っていると、xterm.js は右端に入らない幅2の字を書かずに捨て、カーソルを右端に置く。
// 右端にあった字は残る。
func TestWithWraparoundOffAWideCharacterThatDoesNotFitIsLeftOut(t *testing.T) {
	e := NewSnapshotEmulator(40, 2)
	lastColumn := 39
	writeAll(t, e, "\x1b[?7l"+strings.Repeat("a", 40)+"日")
	checkScreen(t, e, shownScreen{rows: []string{strings.Repeat("a", 40), ""}, cursorX: lastColumn})
	writeAll(t, e, "Z")
	checkScreen(t, e, shownScreen{rows: []string{strings.Repeat("a", 39) + "Z", ""}, cursorX: lastColumn})

	// 右端まで書いて折り返しを待っていても、入らない字を捨てたあとは待たない。折り返しを戻しても、次の字は右端に書く。
	waiting := NewSnapshotEmulator(40, 2)
	writeAll(t, waiting, strings.Repeat("a", 40)+"\x1b[?7l日\x1b[?7hZ")
	checkScreen(t, waiting, shownScreen{rows: []string{strings.Repeat("a", 39) + "Z", ""}, cursorX: lastColumn})
}

// 字は、続く字が結合文字でないと分かるまで持っておく。何が続いても、持っておいた幅2の字は次の行に書く。
func TestAWideCharacterHeldBackIsWrappedWhateverComesNext(t *testing.T) {
	before := strings.Repeat("a", 37) + "日本"
	first := strings.Repeat("a", 37) + "日"
	for name, test := range map[string]struct {
		after string
		rows  []string
	}{
		"a narrow character":       {after: "x", rows: []string{first, "本x", ""}},
		"another wide character":   {after: "語", rows: []string{first, "本語", ""}},
		"a combining mark":         {after: "́", rows: []string{first, "本́", ""}},
		"a carriage return and LF": {after: "\r\nx", rows: []string{first, "本", "x"}},
		"a CSI sequence":           {after: "\x1b[1mx", rows: []string{first, "本x", ""}},
		"an ESC sequence":          {after: "\x1b7x", rows: []string{first, "本x", ""}},
		"an OSC sequence":          {after: "\x1b]0;r100\x07x", rows: []string{first, "本x", ""}},
		"a DCS sequence":           {after: "\x1bP$q\"p\x1b\\x", rows: []string{first, "本x", ""}},
		"an APC sequence":          {after: "\x1b_r100\x1b\\x", rows: []string{first, "本x", ""}},
		"a PM sequence":            {after: "\x1b^r100\x1b\\x", rows: []string{first, "本x", ""}},
		"a SOS sequence":           {after: "\x1bXr100\x1b\\x", rows: []string{first, "本x", ""}},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(40, 3)
			writeAll(t, e, before+test.after)
			if got := shownRows(e); !slices.Equal(got, test.rows) {
				t.Fatalf("screen = %q, want %q", got, test.rows)
			}
		})
	}
}

// 出力の終わりに持っておいた字も、読み終えたときに次の行へ書く。字のバイトが2回の読み取りに分かれても同じである。
func TestAWideCharacterAtTheEndOfAReadIsWrapped(t *testing.T) {
	first := strings.Repeat("a", 37) + "日"
	for name, newEmulator := range map[string]func(int, int) *SnapshotEmulator{
		"the snapshot emulator":      NewSnapshotEmulator,
		"the leaving lines emulator": NewLeavingLinesEmulator,
	} {
		t.Run(name, func(t *testing.T) {
			e := newEmulator(40, 3)
			writeAll(t, e, first+"本")
			// CellAt は持っておいた字を書き出さないので、読み取りが書いたものを見る。
			if cell := e.CellAt(0, 1); cell == nil || cell.Content != "本" {
				t.Fatalf("after one read the next row starts with %+v, want 本", cell)
			}
			split := newEmulator(40, 3)
			wide := []byte("本")
			writeAll(t, split, first+string(wide[:1]))
			writeAll(t, split, string(wide[1:]))
			if cell := split.CellAt(0, 1); cell == nil || cell.Content != "本" {
				t.Fatalf("after a read split inside the character the next row starts with %+v, want 本", cell)
			}
		})
	}
}

// 字を書いた画面を流れた行は、右端の空いたマスを字の間の空白と見ない。行は、字の桁数と、書かれた画面の幅と、
// 幅2の字で始まるかも持つ。
func TestARowLeftByAWideCharacterThatWrappedSaysItsLastColumnIsNotText(t *testing.T) {
	e := NewLeavingLinesEmulator(40, 2)
	writeAll(t, e, strings.Repeat("a", 39)+"日本\r\n"+strings.Repeat("b", 38)+"語\r\n\r\n")
	left := e.TakeLeftLines()
	want := []TextLine{
		{Text: strings.Repeat("a", 39), Columns: 39, Width: 40, WrapGap: true},
		{Text: "日本", Columns: 4, Width: 40, StartsWide: true},
		{Text: strings.Repeat("b", 38) + "語", Columns: 40, Width: 40},
	}
	var got []TextLine
	for _, line := range left {
		got = append(got, line.TextLine)
	}
	if !slices.Equal(got, want) {
		t.Fatalf("left = %+v, want %+v", got, want)
	}
}

// 幅2の字が次の行へ移って空いた右端の桁は、ほかの空いたマスと同じに " " である。"" は幅2の字の右半分を表す。
func TestTheColumnAWideCharacterLeftEmptyShowsAsAnEmptyCell(t *testing.T) {
	e := NewSnapshotEmulator(40, 2)
	writeAll(t, e, strings.Repeat("a", 39)+"日")
	if got := e.ShownCells()[0][39]; got != " " {
		t.Fatalf("the last column shows %q, want an empty cell", got)
	}
}

// 幅2の字の右半分を、別の幅2の字の左半分に重ねて書くと、重ねられた字は消え、その右半分は空白になる。バッファの
// SetCell はその右半分を字の無い幅0のマスのまま残し、スナップショットはそのマスを書かないので、行のそこから右が
// 1桁左にずれていた。
func TestAWideCharacterWrittenOverTheLeftHalfOfAnotherErasesItWhole(t *testing.T) {
	e := NewSnapshotEmulator(10, 2)
	writeAll(t, e, "a語x\r日")
	checkScreen(t, e, shownScreen{rows: []string{"日 x", ""}, cursorX: 2})
}

// 字を書いて半分だけ残った幅2の字は、xterm.js（InputHandler の print）と同じに、書いたときのペンの空白になる。
// バッファの SetCell は、消える字の見た目の空白にする。
func TestTheHalfOfAWideCharacterLeftByPrintingIsBlankInThePen(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		rows   []string
		blank  int
	}{
		"a narrow character over the left half":             {output: "ab語\x1b[41m\rxyz", rows: []string{"xyz", ""}, blank: 3},
		"a narrow character over the right half":            {output: "ab語\x1b[41m\x1b[1;4Hx", rows: []string{"ab x", ""}, blank: 2},
		"a wide character over the left half of another":    {output: "a語x\x1b[41m\r日", rows: []string{"日 x", ""}, blank: 2},
		"a wide character over the right half of another":   {output: "語x\x1b[41m\x1b[1;2H日", rows: []string{" 日", ""}, blank: 0},
		"the last column emptied for a wide one that wraps": {output: "aaaaaaaa語\x1b[41m\x1b[1;10H日", rows: []string{"aaaaaaaa", "日"}, blank: 8},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(10, 2)
			writeAll(t, e, test.output)
			if got := shownRows(e); !slices.Equal(got, test.rows) {
				t.Fatalf("screen = %q, want %q", got, test.rows)
			}
			cell := e.CellAt(test.blank, 0)
			if cell == nil || cell.Content != " " || cell.Width != 1 || cell.Style.Bg != ansi.Red {
				t.Fatalf("column %d is %+v, want a blank in the pen's background", test.blank, cell)
			}
		})
	}
}

// 結合文字や ZWJ は、前の字と別の読み取りで届いても、前の字のマスに付く。xterm.js は、字のあとに制御が来るまで、
// 次の字が前の字に付くかを見る。
func TestACharacterThatJoinsTheOneBeforeItJoinsItAcrossReads(t *testing.T) {
	for name, test := range map[string]struct {
		pieces []string
		want   shownScreen
	}{
		"a combining mark mid row": {
			pieces: []string{"pqe", "́z"}, want: shownScreen{rows: []string{"pqéz", ""}, cursorX: 4},
		},
		"a combining mark after the last column": {
			pieces: []string{"abcde", "́z"},
			want:   shownScreen{rows: []string{"abcdé", "z"}, cursorX: 1, cursorY: 1},
		},
		"a combining mark after a wide character": {
			pieces: []string{"か", "゙z"}, want: shownScreen{rows: []string{"がz", ""}, cursorX: 3},
		},
		"a zero width joiner after an emoji": {
			pieces: []string{"👩", "\u200d💻z"}, want: shownScreen{rows: []string{"👩\u200d💻z", ""}, cursorX: 4},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(5, 2)
			for _, piece := range test.pieces {
				writeAll(t, e, piece)
			}
			checkScreen(t, e, test.want)
		})
	}
}

// 挿入モード（IRM、CSI 4 h）で書いた字は、xterm.js と同じに、カーソルから右の字を右へずらしてから入る。右端から
// 出た字は消える。上流は、モードを覚えるだけで、字を上書きする。
func TestInInsertModeAPrintedCharacterShiftsTheRestOfTheRowRight(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"narrow characters": {
			output: "abcdef\x1b[4D\x1b[4hXY", want: shownScreen{rows: []string{"abXYcdef", ""}, cursorX: 4},
		},
		"a wide character": {
			output: "abcd\x1b[2D\x1b[4h日", want: shownScreen{rows: []string{"ab日cd", ""}, cursorX: 4},
		},
		"characters pushed past the right edge are lost": {
			output: "abcdefgh\x1b[1G\x1b[4hXY", want: shownScreen{rows: []string{"XYabcdef", ""}, cursorX: 2},
		},
		"a wide character pushed halfway past the right edge is erased": {
			output: "abcdef日\x1b[1G\x1b[4hX", want: shownScreen{rows: []string{"Xabcdef", ""}, cursorX: 1},
		},
		"after the mode is reset, a character overwrites again": {
			output: "abcdef\x1b[4D\x1b[4hX\x1b[4lY", want: shownScreen{rows: []string{"abXYdef", ""}, cursorX: 4},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(8, 2)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}
