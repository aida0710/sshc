package vt

import (
	"slices"
	"testing"
)

// textsLeftAndShown は、主画面から流れた行と、まだ主画面にある行の字を、ログに書く順に並べたものである。
func textsLeftAndShown(e *SnapshotEmulator) []string {
	var texts []string
	for _, line := range e.TakeLeftLines() {
		texts = append(texts, line.Text)
	}
	return append(texts, mainScreenTexts(e)...)
}

// 画面を狭めると、上流は行の右を切る。セッションのログに書く行には、切れた右の字も残る。字はプログラムが書いた
// もので、ブラウザのターミナルも、狭めた画面に行を折り返し直して残す。
func TestALineKeepsTheTextANarrowerScreenCuts(t *testing.T) {
	for name, test := range map[string]struct {
		output, after string
		want          []string
	}{
		"a row that stays on the screen": {
			output: "pelican dunlin r100\r\n$ ",
			want:   []string{"pelican dunlin r100", "$"},
		},
		"a row that scrolls off": {
			output: "one\r\npelican dunlin r100\r\n$ ", after: "\r\na\r\nb\r\nc",
			want: []string{"one", "pelican dunlin r100", "$", "a", "b", "c"},
		},
		"the row the cursor is on": {
			output: "pelican dunlin r100", after: "\r\nok",
			want: []string{"pelican dunlin r100", "ok"},
		},
		"a wide character across the new right edge": {
			output: "pelican d鍵unlin\r\n$ ",
			want:   []string{"pelican d鍵unlin", "$"},
		},
		"the screen is erased": {
			output: "pelican dunlin r100\r\n$ ", after: "\x1b[2J",
			want: []string{"pelican dunlin r100", "$"},
		},
		"the cursor moves and the colour changes": {
			output: "pelican dunlin r100\r\n$ ", after: "\x1b[1;1H\x1b[31m\x1b[2;3H",
			want: []string{"pelican dunlin r100", "$"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewLeavingLinesEmulator(20, 3)
			writeAll(t, e, test.output)
			e.Resize(10, 3)
			writeAll(t, e, test.after)
			if got := textsLeftAndShown(e); !slices.Equal(got, test.want) {
				t.Fatalf("lines = %q, want %q", got, test.want)
			}
		})
	}
}

// プログラムが狭めたあとの行に書くか、行を消すか、行を動かすと、その行は描き直されたものである。狭める前の続きを
// 付けたままにすると、もう画面に無い字がログに出る。
func TestALineDrawnAgainOnTheNarrowerScreenDropsTheTextThatWasCut(t *testing.T) {
	for name, test := range map[string]struct {
		after string
		want  []string
	}{
		"a character is printed on the row": {
			after: "\x1b[1;1Hx", want: []string{"xelican du", "$"},
		},
		"the row is printed again as it was": {
			after: "\x1b[1;1Hpelican du", want: []string{"pelican du", "$"},
		},
		"the row is erased from the cursor": {
			after: "\x1b[1;4H\x1b[K", want: []string{"pel", "$"},
		},
		"a blank row is erased": {
			after: "\x1b[1;1H\x1b[2K\x1b[K", want: []string{"", "$"},
		},
		"the screen is erased from the cursor's row": {
			after: "\x1b[1;4H\x1b[J", want: []string{"pel"},
		},
		"the screen is erased up to the cursor's row": {
			after: "\x1b[2;1H\x1b[1J", want: nil,
		},
		"a character is inserted": {
			after: "\x1b[1;1H\x1b[@", want: []string{" pelican d", "$"},
		},
		"a character is deleted": {
			after: "\x1b[1;1H\x1b[P", want: []string{"elican du", "$"},
		},
		"characters are erased": {
			after: "\x1b[1;1H\x1b[3X", want: []string{"   ican du", "$"},
		},
		"a row is inserted above it": {
			after: "\x1b[1;1H\x1b[L", want: []string{"", "pelican du", "$"},
		},
		"the rows scroll down": {
			after: "\x1b[T", want: []string{"", "pelican du", "$"},
		},
		"the cursor moves up from the top row": {
			after: "\x1b[1;1H\x1bM", want: []string{"", "pelican du", "$"},
		},
		"the 8-bit control moves the cursor up from the top row": {
			after: "\x1b[1;1H\x8d", want: []string{"", "pelican du", "$"},
		},
		"a character is repeated on the row": {
			after: "\x1b[1;1Hx\x1b[2b", want: []string{"xxxican du", "$"},
		},
		"a combining mark joins a character of the row": {
			after: "\x1b[1;1He\u0301", want: []string{"e\u0301elican du", "$"},
		},
		"the terminal is reset": {
			after: "\x1bc", want: nil,
		},
		"the terminal is reset while a full-screen program is shown": {
			after: "\x1b[?1049h\x1bc", want: nil,
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewLeavingLinesEmulator(20, 3)
			writeAll(t, e, "pelican dunlin r100\r\n$ ")
			e.Resize(10, 3)
			writeAll(t, e, test.after)
			if got := mainScreenTexts(e); !slices.Equal(got, test.want) {
				t.Fatalf("the screen = %q, want %q", got, test.want)
			}
		})
	}
}

// 余白の中だけを流すと、余白の上の行は画面を出ずに消える。その行の続きは、上がってきた行のものではない。
func TestTextThatWasCutDoesNotMoveToTheRowThatScrollsIntoItsPlace(t *testing.T) {
	e := NewLeavingLinesEmulator(20, 4)
	writeAll(t, e, "top\r\npelican dunlin r100\r\nmirage\r\n$ ")
	e.Resize(10, 4)
	writeAll(t, e, "\x1b[2;4r\x1b[4;1H\n")
	if got, want := textsLeftAndShown(e), []string{"top", "mirage", "$"}; !slices.Equal(got, want) {
		t.Fatalf("lines = %q, want %q", got, want)
	}
}

// 別画面のプログラムが書いても消しても、主画面の行は変わらない。
func TestWhatAFullScreenProgramDrawsLeavesTheTextThatWasCutOnTheMainScreen(t *testing.T) {
	e := NewLeavingLinesEmulator(20, 3)
	writeAll(t, e, "pelican dunlin r100\r\n$ ")
	e.Resize(10, 3)
	writeAll(t, e, "\x1b[?1049h\x1b[1;1Hmirage\x1b[K\x1b[L\x1b[2J\x1b[?1049l")
	if got, want := mainScreenTexts(e), []string{"pelican dunlin r100", "$"}; !slices.Equal(got, want) {
		t.Fatalf("the screen = %q, want %q", got, want)
	}
}

// 広げ直すと、切れた字は行に戻る。さらに狭めても、切れた字は順に残る。
func TestTextThatWasCutComesBackWhenTheScreenIsMadeWiderAgain(t *testing.T) {
	for name, widths := range map[string][]int{
		"back to the first width":   {10, 20},
		"wider than at first":       {10, 25},
		"partly back":               {10, 15},
		"narrower twice":            {12, 8},
		"narrower, wider, narrower": {10, 14, 6},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewLeavingLinesEmulator(20, 3)
			writeAll(t, e, "pelican dunlin r100\r\n$ ")
			for _, width := range widths {
				e.Resize(width, 3)
			}
			if got, want := mainScreenTexts(e), []string{"pelican dunlin r100", "$"}; !slices.Equal(got, want) {
				t.Fatalf("the screen = %q, want %q", got, want)
			}
		})
	}
}

// 広げ直した行は、もとの行と同じに画面にある。そこへ書いた字は、行の字を置き換える。
func TestARowMadeWiderAgainIsDrawnOnAsBefore(t *testing.T) {
	e := NewLeavingLinesEmulator(20, 3)
	writeAll(t, e, "pelican dunlin r100\r\n$ ")
	e.Resize(10, 3)
	e.Resize(20, 3)
	writeAll(t, e, "\x1b[1;16HR")
	if got, want := mainScreenTexts(e), []string{"pelican dunlin R100", "$"}; !slices.Equal(got, want) {
		t.Fatalf("the screen = %q, want %q", got, want)
	}
}

// 狭めたあとで低くしても、切れた字は、その行と一緒に流れるか、画面に残る。
func TestTextThatWasCutStaysWithItsRowWhenTheScreenIsMadeShorter(t *testing.T) {
	for name, test := range map[string]struct {
		height int
		left   []string
		shown  []string
	}{
		"the row stays on the screen": {
			height: 3, left: []string{"one"}, shown: []string{"pelican dunlin r100", "mirage dunlin pelican", "$"},
		},
		"the row leaves the screen": {
			height: 2, left: []string{"one", "pelican dunlin r100"}, shown: []string{"mirage dunlin pelican", "$"},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewLeavingLinesEmulator(30, 4)
			writeAll(t, e, "one\r\npelican dunlin r100\r\nmirage dunlin pelican\r\n$ ")
			e.Resize(10, 4)
			e.Resize(10, test.height)
			var left []string
			for _, line := range e.TakeLeftLines() {
				left = append(left, line.Text)
			}
			if !slices.Equal(left, test.left) {
				t.Fatalf("lines that left = %q, want %q", left, test.left)
			}
			if got := mainScreenTexts(e); !slices.Equal(got, test.shown) {
				t.Fatalf("the screen = %q, want %q", got, test.shown)
			}
		})
	}
}

// 幅が変わる前から画面にある行は、プログラムが描き直すまで、変わる前の幅で書かれた行である。右端までの空いた桁の
// 数は、その幅で数える。
func TestARowOnTheScreenWhenTheWidthChangesKeepsTheWidthItWasWrittenAt(t *testing.T) {
	for name, test := range map[string]struct {
		width int
		after string
		want  []int
	}{
		"the screen is made wider":    {width: 30, want: []int{20, 20}},
		"the screen is made narrower": {width: 10, want: []int{20, 20}},
		"a row written afterwards": {
			width: 30, after: "\r\nmirage", want: []int{20, 20, 30},
		},
		"a row printed on afterwards": {
			width: 30, after: "\x1b[1;1Hx", want: []int{30, 20},
		},
		"a row erased afterwards and written again": {
			width: 30, after: "\x1b[1;1H\x1b[Kdunlin", want: []int{30, 20},
		},
		"rows that scroll off": {
			width: 30, after: "\r\na\r\nb\r\nc", want: []int{20, 20, 30, 30, 30},
		},
	} {
		t.Run(name, func(t *testing.T) {
			e := NewLeavingLinesEmulator(20, 3)
			writeAll(t, e, "pelican dunlin r100\r\n$ ")
			e.Resize(test.width, 3)
			writeAll(t, e, test.after)
			var widths []int
			for _, line := range e.TakeLeftLines() {
				widths = append(widths, line.Width)
			}
			for _, line := range e.MainScreenLines() {
				widths = append(widths, line.Width)
			}
			if !slices.Equal(widths, test.want) {
				t.Fatalf("widths = %v, want %v", widths, test.want)
			}
		})
	}
}

// 幅2の字が次の行へ移って空いた右端の桁は、幅が変わったあとも、行が書かれたときの右端の桁として見分ける。
func TestTheColumnAWideCharacterLeftEmptyIsStillKnownAfterTheWidthChanges(t *testing.T) {
	for name, width := range map[string]int{"wider": 16, "narrower": 6} {
		t.Run(name, func(t *testing.T) {
			e := NewLeavingLinesEmulator(10, 3)
			writeAll(t, e, "pelican r鍵\r\n$ ")
			e.Resize(width, 3)
			lines := e.MainScreenLines()
			if len(lines) != 3 || lines[0].Text != "pelican r" || !lines[0].WrapGap || lines[1].Text != "鍵" {
				t.Fatalf("lines = %+v", lines)
			}
		})
	}
}
