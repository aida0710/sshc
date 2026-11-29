package vt

import (
	"strings"
	"testing"

	"github.com/charmbracelet/x/ansi"
)

// ICH（CSI Ps @）は、カーソルの上の幅2の字も、ほかの字と同じに右へずらす。bash の readline は、日本語の前に字を
// 差し込むとき、ICH で行の残りをずらしてから字を書く。
func TestInsertingCharactersMovesTheWideCharacterUnderTheCursorRight(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"one column": {
			output: "日本ab\x1b[1;1H\x1b[@",
			want:   shownScreen{rows: []string{" 日本ab", ""}},
		},
		"three columns": {
			output: "日本ab\x1b[1;1H\x1b[3@",
			want:   shownScreen{rows: []string{"   日本ab", ""}},
		},
		"readline puts a character before Japanese": {
			output: "$ echo 日本\b\b\b\b\x1b[1@x",
			want:   shownScreen{rows: []string{"$ echo x日本", ""}, cursorX: 8},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(40, 2)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}

// カーソルが幅2の字の右半分にあるときの ICH は、xterm.js（BufferLine の insertCells）と同じに、先にその字を空けて
// から、行の残りを右へずらす。後ろの字は、差し込んだ桁の数だけ右へ動く。
func TestInsertingCharactersOnTheRightHalfOfAWideCharacterErasesIt(t *testing.T) {
	e := NewSnapshotEmulator(40, 2)
	writeAll(t, e, "a日本b\x1b[1;3H\x1b[@")
	checkScreen(t, e, shownScreen{rows: []string{"a   本b", ""}, cursorX: 2})
}

// ICH で幅2の字の右半分から右へずらした残りは、その字の背景色のまま空く。xterm.js（BufferLine の insertCells）は
// その半分を字の属性のまま幅0のマスとして残し、WebGL の描画はそのマスにも字の背景色を塗る。空けたマスと、
// 消えた左半分は、ICH を受けたときのペンで空く。
func TestTheRestOfAWideCharacterInsertedIntoKeepsItsBackground(t *testing.T) {
	e := NewSnapshotEmulator(40, 2)
	writeAll(t, e, "a\x1b[41m日\x1b[0m本b\x1b[1;3H\x1b[43m\x1b[@")
	checkScreen(t, e, shownScreen{rows: []string{"a   本b", ""}, cursorX: 2})
	for column, want := range map[int]ansi.Color{1: ansi.Yellow, 2: ansi.Yellow, 3: ansi.Red} {
		if cell := e.CellAt(column, 0); cell == nil || cell.Style.Bg != want {
			t.Fatalf("column %d is %+v, want a blank in background %v", column, cell, want)
		}
	}
}

// DCH（CSI Ps P）は、カーソルの右の幅2の字も、ほかの字と同じに左へずらす。bash の readline は、日本語の前の字を
// 消すとき、DCH で行の残りを詰める。
func TestDeletingCharactersMovesTheWideCharactersAfterTheCursorLeft(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"one column": {
			output: "ab日本c\x1b[1;1H\x1b[P",
			want:   shownScreen{rows: []string{"b日本c", ""}},
		},
		"readline deletes a character before Japanese": {
			output: "$ echo x日本\x1b[1;8H\x1b[P",
			want:   shownScreen{rows: []string{"$ echo 日本", ""}, cursorX: 7},
		},
		"readline deletes two characters before Japanese": {
			output: "$ echo xy日本\x1b[1;8H\x1b[2P",
			want:   shownScreen{rows: []string{"$ echo 日本", ""}, cursorX: 7},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(40, 2)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}

// DCH で幅2の字の片方の半分だけを消すと、xterm.js（BufferLine の deleteCells）と同じに、残った半分を空白にする。
// 後ろの字は、消した桁の数だけ左へ動く。
func TestDeletingHalfOfAWideCharacterErasesTheOtherHalf(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"the left half": {
			output: "日本ab\x1b[1;1H\x1b[P",
			want:   shownScreen{rows: []string{" 本ab", ""}},
		},
		"the right half": {
			output: "a日本b\x1b[1;3H\x1b[P",
			want:   shownScreen{rows: []string{"a 本b", ""}, cursorX: 2},
		},
		// 後ろの字の右半分がカーソルに来ても、前の字の左半分と1字にはしない。
		"the right half and the left half of the next one": {
			output: "a日本b\x1b[1;3H\x1b[2P",
			want:   shownScreen{rows: []string{"a  b", ""}, cursorX: 2},
		},
		"the right half and the next two": {
			output: "a日本語b\x1b[1;3H\x1b[4P",
			want:   shownScreen{rows: []string{"a  b", ""}, cursorX: 2},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(40, 2)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}

// 画面を狭めて右半分を切られた幅2の字は、空いたマスになる。スナップショットがその字を最後の桁に書くと、
// ブラウザのターミナルは次の行へ折り返し、下の行なら画面を流す。
func TestAWideCharacterCutByANarrowerScreenIsErased(t *testing.T) {
	e := NewSnapshotEmulator(40, 2)
	writeAll(t, e, strings.Repeat("a", 38)+"日\r\n")
	e.Resize(39, 2)
	checkScreen(t, e, shownScreen{rows: []string{strings.Repeat("a", 38), ""}, cursorY: 1})
	if snapshot := e.Snapshot(); strings.Contains(snapshot, "日") {
		t.Fatalf("the snapshot still writes the cut character: %q", snapshot)
	}
}

// ICH・DCH は、カーソルが上下の余白の外にあっても、その行の字をずらす。xterm.js は上下の余白を見ない。上流は、
// 余白の外では何もしない。
func TestShiftingCharactersOutsideTheTopAndBottomMarginsStillShifts(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"ICH above the margins": {output: "abcdef\x1b[2;3r\x1b[@", want: shownScreen{rows: []string{" abcdef", "", "", ""}}},
		"DCH above the margins": {output: "abcdef\x1b[2;3r\x1b[P", want: shownScreen{rows: []string{"bcdef", "", "", ""}}},
		"DCH below the margins": {
			output: "\x1b[1;2r\x1b[4;1Habcdef\x1b[4;1H\x1b[2P",
			want:   shownScreen{rows: []string{"", "", "", "cdef"}, cursorY: 3},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(40, 4)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}
