package vt

import (
	"testing"

	"github.com/charmbracelet/x/ansi"
)

// 代替画面へ入るとき（?47h、?1047h、?1049h）、xterm.js はカーソルをその位置のまま引き継ぎ、代替画面をそのときの
// 背景色で埋める。出るとき（?47l、?1047l）は、代替画面のカーソルの位置を通常の画面へ引き継ぐ。?1049l は、通常の
// 画面にいても、保存したカーソルを戻す。上流は、入るときにカーソルを左上へ動かして既定の色で消し、?47 は扱わない。
func TestSwitchingScreensCarriesTheCursorAsXtermJSDoes(t *testing.T) {
	for name, test := range map[string]struct {
		output    string
		want      shownScreen
		alternate bool
	}{
		"?1049h keeps the cursor where it was": {
			output: "\r\nab\x1b[?1049hX", alternate: true,
			want: shownScreen{rows: []string{"", "  X", ""}, cursorX: 3, cursorY: 1},
		},
		"?1047h keeps the cursor where it was": {
			output: "\r\nab\x1b[?1047hX", alternate: true,
			want: shownScreen{rows: []string{"", "  X", ""}, cursorX: 3, cursorY: 1},
		},
		"?47h shows the alternate screen": {
			output: "\r\nab\x1b[?47hX", alternate: true,
			want: shownScreen{rows: []string{"", "  X", ""}, cursorX: 3, cursorY: 1},
		},
		"?1047l leaves the cursor where it was on the alternate screen": {
			output: "ab\x1b[?1047h\x1b[3;5H\x1b[?1047lX",
			want:   shownScreen{rows: []string{"ab", "", "    X"}, cursorX: 5, cursorY: 2},
		},
		"?1047h keeps waiting to wrap": {
			output: "aaaaaaaaaaaaaaaaaaaa\x1b[?1047hw", alternate: true,
			want: shownScreen{rows: []string{"", "w", ""}, cursorX: 1, cursorY: 1},
		},
		"?1049l on the normal screen restores the saved cursor": {
			output: "ab\x1b7cd\x1b[?1049lX",
			want:   shownScreen{rows: []string{"abXd", "", ""}, cursorX: 3},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(20, 3)
			writeAll(t, e, test.output)
			if e.altScreenShown() != test.alternate {
				t.Fatalf("the alternate screen is shown: %v, want %v", e.altScreenShown(), test.alternate)
			}
			checkScreen(t, e, test.want)
		})
	}
}

func TestTheAlternateScreenStartsInTheBackgroundOfTheTime(t *testing.T) {
	e := NewSnapshotEmulator(20, 3)
	writeAll(t, e, "\x1b[44m\x1b[?1049h")
	if cell := e.CellAt(5, 1); cell == nil || cell.Style.Bg != ansi.Blue {
		t.Fatalf("a cell of the alternate screen is %+v, want it erased in the background of the time", cell)
	}
}

// 原点モード（DECOM、?6）を切り替えると、xterm.js はカーソルを原点へ動かす。有効なら上下の余白の左上、無効なら画面の
// 左上である。上流は、モードを変えるだけでカーソルを動かさない。
func TestSwitchingOriginModeMovesTheCursorToTheOrigin(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"off": {output: "ab\x1b[?6lX", want: shownScreen{rows: []string{"Xb", "", ""}, cursorX: 1}},
		"on":  {output: "ab\x1b[2;3r\x1b[1;2H\x1b[?6hX", want: shownScreen{rows: []string{"ab", "X", ""}, cursorX: 1, cursorY: 1}},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(20, 3)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}
