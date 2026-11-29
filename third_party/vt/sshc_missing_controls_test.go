package vt

import (
	"testing"

	"github.com/charmbracelet/x/ansi"
)

// SCORC（CSI u）は、DECRC と同じに、保存したカーソルの位置とペンを戻す。上流は SCORC を扱わないので、SCOSC（CSI s）と
// SCORC でカーソルを行き来させるプログラムの出力が、戻らなかった位置から書かれていた。
func TestSCORCRestoresTheCursorAndThePenThatSCOSCSaved(t *testing.T) {
	e := NewSnapshotEmulator(20, 3)
	writeAll(t, e, "ab\x1b[41m\x1b[s\x1b[0m\r\ncd\x1b[uX")
	checkScreen(t, e, shownScreen{rows: []string{"abX", "cd", ""}, cursorX: 3})
	if cell := e.CellAt(2, 0); cell == nil || cell.Style.Bg != ansi.Red {
		t.Fatalf("the character after SCORC is %+v, want it in the saved pen's background", cell)
	}
}

// NEL（ESC E）は、次の行の頭へ移り、いちばん下の行では画面を流す。上流は NEL を扱わない。
func TestNELMovesToTheStartOfTheNextRow(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"in the middle of the screen": {
			output: "ab\x1bEcd",
			want:   shownScreen{rows: []string{"ab", "cd", ""}, cursorX: 2, cursorY: 1},
		},
		"on the bottom row": {
			output: "top\x1b[3;1Hab\x1bEcd",
			want:   shownScreen{rows: []string{"", "ab", "cd"}, cursorX: 2, cursorY: 2},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(20, 3)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}

// xterm.js は、左右の余白（DECLRMM の ?69 と DECSLRM）を持たない。?69h は何もせず、CSI Pl ; Pr s はカーソルの保存
// （SCOSC）である。上流は余白を置いてカーソルを左上へ動かし、CR や行の字のずらし方も余白に合わせるので、ブラウザと
// 違う画面になる。
func TestLeftAndRightMarginsAreNotSet(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"the sequence that would set them leaves the cursor where it is": {
			output: "abc\x1b[?69h\x1b[3;8sX", want: shownScreen{rows: []string{"abcX", ""}, cursorX: 4},
		},
		"the sequence that would set them saves the cursor": {
			output: "abc\x1b[?69h\x1b[3;8sX\x1b[2;1H\x1b[uY", want: shownScreen{rows: []string{"abcY", ""}, cursorX: 4},
		},
		"a carriage return goes to the first column": {
			output: "\x1b[?69h\x1b[3;8s\x1b[1;5Hab\rX", want: shownScreen{rows: []string{"X   ab", ""}, cursorX: 1},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(10, 2)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}
