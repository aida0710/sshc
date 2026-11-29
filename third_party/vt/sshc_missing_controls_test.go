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
