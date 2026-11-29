package vt

import "testing"

// 字のまとまりの処理（モード 2027）が無効のとき、ブラウザのターミナルは符号位置ごとに幅を数える（web/src/terminal/
// unicodeWidths.ts）。bash などのプログラムの数え方（wcwidth）と同じである。幅0の字（結合文字、VS16、ZWJ）は前の
// 字のマスに入り、その幅を変えない。肌の色の修飾や ZWJ のあとの絵文字は、自分のマスを取る。上流は、いつも字の
// まとまりごとに数える。
func TestWithoutGraphemeClustersEachCodePointTakesItsOwnCells(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"a skin tone modifier takes two columns of its own": {
			output: "👍🏽x", want: shownScreen{rows: []string{"👍🏽x", ""}, cursorX: 5},
		},
		"an emoji after a zero width joiner takes two columns of its own": {
			output: "👩\u200d💻x", want: shownScreen{rows: []string{"👩\u200d💻x", ""}, cursorX: 5},
		},
		"a variation selector leaves the character before it one column wide": {
			output: "↔\ufe0fx", want: shownScreen{rows: []string{"↔\ufe0fx", ""}, cursorX: 2},
		},
		"a skin tone modifier wraps on its own after an emoji that fills the last two columns": {
			output: "abcdef👍🏽x", want: shownScreen{rows: []string{"abcdef👍", "🏽x"}, cursorX: 3, cursorY: 1},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(8, 2)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}

// 字のまとまりの処理（モード 2027）が有効のあいだは、字のまとまりが1つのマスに入る。絵文字の並びは2桁である。
// DECSTR と RIS は、ブラウザのターミナルと同じに、このモードを切る（web/src/terminal/graphemeClusterMode.ts）。
func TestWithGraphemeClustersAClusterSharesItsCells(t *testing.T) {
	for name, test := range map[string]struct {
		output string
		want   shownScreen
	}{
		"a skin tone": {output: "\x1b[?2027h👍🏽x", want: shownScreen{rows: []string{"👍🏽x", ""}, cursorX: 3}},
		"a zero width joiner sequence": {
			output: "\x1b[?2027h👩\u200d💻x", want: shownScreen{rows: []string{"👩\u200d💻x", ""}, cursorX: 3},
		},
		"a variation selector": {
			output: "\x1b[?2027h↔\ufe0fx", want: shownScreen{rows: []string{"↔\ufe0fx", ""}, cursorX: 3},
		},
		"a flag": {output: "\x1b[?2027h🇯🇵x", want: shownScreen{rows: []string{"🇯🇵x", ""}, cursorX: 3}},
		"after the mode is reset": {
			output: "\x1b[?2027h\x1b[?2027l👍🏽x", want: shownScreen{rows: []string{"👍🏽x", ""}, cursorX: 5},
		},
		"after a soft reset": {
			output: "\x1b[?2027h\x1b[!p👍🏽x", want: shownScreen{rows: []string{"👍🏽x", ""}, cursorX: 5},
		},
		"after a full reset": {
			output: "\x1b[?2027h\x1bc👍🏽x", want: shownScreen{rows: []string{"👍🏽x", ""}, cursorX: 5},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewSnapshotEmulator(8, 2)
			writeAll(t, e, test.output)
			checkScreen(t, e, test.want)
		})
	}
}
