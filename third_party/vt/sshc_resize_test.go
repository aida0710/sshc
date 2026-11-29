package vt

import (
	"slices"
	"strings"
	"testing"
)

// 画面を低くすると、xterm.js は、カーソルより下の行を先に捨て、足りない分は上の行を流して、カーソルの行を残す。
// 上流は下の行を切るので、カーソルのある行（シェルのプロンプト）が消え、続く出力が別の行に重なる。
func TestMakingTheScreenShorterKeepsTheRowTheCursorIsOn(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		height int
		want   shownScreen
	}{
		"the cursor on the bottom row": {
			output: "one\r\ntwo\r\nthree\r\nfour", height: 2,
			want: shownScreen{rows: []string{"three", "four"}, cursorX: 4, cursorY: 1},
		},
		"rows below the cursor go first": {
			output: "one\r\ntwo\r\nthree\r\nfour\x1b[2;1H", height: 3,
			want: shownScreen{rows: []string{"one", "two", "three"}, cursorY: 1},
		},
		"rows below the cursor go first, then rows above it": {
			output: "one\r\ntwo\r\nthree\r\nfour\x1b[2;1H", height: 1,
			want: shownScreen{rows: []string{"two"}},
		},
		"on the alternate screen": {
			output: "\x1b[?1049hone\r\ntwo\r\nthree\r\nfour", height: 2,
			want: shownScreen{rows: []string{"three", "four"}, cursorX: 4, cursorY: 1},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(10, 4)
			writeAll(t, e, test.output)
			e.Resize(10, test.height)
			checkScreen(t, e, test.want)
		})
	}
}

// 画面を低くして上へ流れた行は、流れた行として残る（セッションのログに書く行）。
func TestRowsPushedOffByMakingTheScreenShorterAreLinesThatLeftIt(t *testing.T) {
	e := NewLeavingLinesEmulator(10, 4)
	writeAll(t, e, "one\r\ntwo\r\nthree\r\nfour")
	e.Resize(10, 2)
	var left []string
	for _, line := range e.TakeLeftLines() {
		left = append(left, line.Text)
	}
	if want := []string{"one", "two"}; !slices.Equal(left, want) {
		t.Fatalf("lines that left = %q, want %q", left, want)
	}
	if got, want := mainScreenTexts(e), []string{"three", "four"}; !slices.Equal(got, want) {
		t.Fatalf("the screen = %q, want %q", got, want)
	}
}

// ログ用の画面を狭めると、xterm.js と同じに、入りきらない行を下の行へ折り返し直す。右端で折り返してつながった
// 行は、つないでから折り返し直す。足した行の分は、カーソルより下の空いた行を先に捨て、足りなければ上の行を
// 流す。カーソルの行は、xterm.js と同じに折り返し直さず、新しい右端で切る（プログラムが描き直す）。
func TestNarrowingTheLogScreenWrapsTheRowsThatNoLongerFitAgain(t *testing.T) {
	a40, a10 := strings.Repeat("a", 40), strings.Repeat("a", 10)
	for name, test := range map[string]struct {
		output     string
		width      int
		wantLeft   []string
		wantScreen shownScreen
	}{
		"a row longer than the new width": {
			output: "$ echo pelican-dunlin-mirage-r100\r\npelican-dunlin-mirage-r100\r\n$ ", width: 20,
			wantLeft: []string{"$ echo pelican-dunli"},
			wantScreen: shownScreen{
				rows:    []string{"n-mirage-r100", "pelican-dunlin-mirag", "e-r100", "$"},
				cursorX: 2, cursorY: 3,
			},
		},
		"rows that wrapped at the right edge": {
			output: a40 + "bbbbbbbbbb\r\n$ ", width: 30,
			wantScreen: shownScreen{
				rows:    []string{strings.Repeat("a", 30), a10 + "bbbbbbbbbb", "$", ""},
				cursorX: 2, cursorY: 2,
			},
		},
		"a wide character on the new right edge": {
			output: strings.Repeat("a", 29) + "鍵b\r\n$ ", width: 30,
			wantScreen: shownScreen{
				rows:    []string{strings.Repeat("a", 29), "鍵b", "$", ""},
				cursorX: 2, cursorY: 2,
			},
		},
		"the row of the cursor and the rows it wrapped from": {
			output: "$ " + a40 + "bbbbbbbbbb", width: 30,
			wantScreen: shownScreen{
				rows:    []string{"$ " + strings.Repeat("a", 28), "aa" + strings.Repeat("b", 10), "", ""},
				cursorX: 12, cursorY: 1,
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewLeavingLinesEmulator(40, 4)
			writeAll(t, e, test.output)
			e.Resize(test.width, 4)
			var left []string
			for _, line := range e.TakeLeftLines() {
				left = append(left, line.Text)
			}
			if !slices.Equal(left, test.wantLeft) {
				t.Fatalf("lines that left = %q, want %q", left, test.wantLeft)
			}
			checkScreen(t, e, test.wantScreen)
		})
	}
}

// 幅2の字を次の行へ送って空いた右端の桁は、字の間の空白ではない（TextLine の WrapGap）。
func TestARowWrappedAgainBeforeAWideCharacterEndsInAWrapGap(t *testing.T) {
	e := NewLeavingLinesEmulator(40, 3)
	writeAll(t, e, strings.Repeat("a", 29)+"鍵b\r\n$ ")
	e.Resize(30, 3)
	lines := e.MainScreenLines()
	if len(lines) == 0 || !lines[0].WrapGap {
		t.Fatalf("lines = %+v, want the first to end in a wrap gap", lines)
	}
}
