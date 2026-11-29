package vt

import (
	"slices"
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
