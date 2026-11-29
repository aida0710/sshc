package vt

import "testing"

// IL・DL のあと、カーソルは同じ行の左端へ戻る。上流は、上下の余白の上端が画面の頭でないと、カーソルを余白の上端の
// 行数だけ下へ動かすので、続く出力が下の行に書かれていた。
func TestInsertingAndDeletingLinesKeepsTheCursorOnItsRow(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"IL": {
			output: "\x1b[2;4r\x1b[2;1Hab\x1b[Lx",
			want:   shownScreen{rows: []string{"", "x", "ab", ""}, cursorX: 1, cursorY: 1},
		},
		"DL": {
			output: "\x1b[2;4r\x1b[2;1Hab\r\ncd\x1b[2;2H\x1b[Mx",
			want:   shownScreen{rows: []string{"", "xd", "", ""}, cursorX: 1, cursorY: 1},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(20, 4)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}
