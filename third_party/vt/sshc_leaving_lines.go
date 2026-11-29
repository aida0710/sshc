package vt

import (
	"strings"
	"unicode/utf8"

	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/ansi"
)

// leavingLinesCapacity は、主画面の scrollback が持つ行の数である。溢れると上流の Scrollback は古い行を黙って
// 捨て、捨てるたびに残りを詰め直す。そこで Write は、出力を、この半分の行数より多くは流せない長さに区切って
// 読み、区切るたびに行を移す（moveLeftLines）。残りの半分は、区切りを字の切れ目まで延ばした分に充てる
// （pieceEnd）。延ばす分は ASCII でないバイトで、1バイトで多くて1行を流す（C1 の IND は1バイトで1行を流す）。
// そこで延ばすのも、この半分のバイト数までにする（pieceExtensionLimit）。
const leavingLinesCapacity = 1 << 16

// pieceExtensionLimit は、pieceEnd が区切りを延ばすバイト数の上限である（leavingLinesCapacity）。
const pieceExtensionLimit = leavingLinesCapacity / 2

// leavingLinesPerByte は、出力の1バイトで主画面から流れうる行の数の上限である。1バイトで終わる操作のうち、
// 多く流すのは画面を消す ED、流す SU・DL、画面より長い REP で、どれも画面の行と、REP が埋めきるのに書く数行
// （repeatSettlingRows と、最後の半端な行と、持っておいた1字の行）より多くは流さない。
func leavingLinesPerByte(height int) int {
	return height + repeatSettlingRows + 2
}

// NewLeavingLinesEmulator returns an emulator that keeps the lines leaving its main screen, for a log of what a
// terminal showed (the session log, internal/sessionlog). A line leaves when output scrolls it off the top of the
// screen, and when the screen is erased: then the rows down to the last one with text leave, blank rows between them
// included. Lines on the alternate screen never leave into the log: a full-screen program draws there, and the log
// keeps what the shell printed.
func NewLeavingLinesEmulator(width, height int) *SnapshotEmulator {
	e := NewSnapshotEmulator(width, height)
	main := &e.scrs[0]
	main.scrollback = NewScrollback(leavingLinesCapacity)
	e.leavingLines = true
	e.RegisterCsiHandler('J', func(params ansi.Params) bool {
		n, _, _ := params.Param(0, 0)
		switch n {
		case 2:
			if e.scr == main {
				e.pushMainRowsWithText()
				e.resizedRows = nil
			}
			e.scr.Clear()
			return true
		case 3:
			// Erasing the scrollback leaves nothing on the screen; the lines that left are the log's, not the screen's.
			e.scr.Clear()
			return true
		default:
			return false
		}
	})
	return e
}

// pushMainRowsWithText puts the rows of the main screen down to the last one with text into its scrollback.
func (e *SnapshotEmulator) pushMainRowsWithText() {
	last := e.lastMainRowWithText()
	for y := 0; y <= last; y++ {
		e.pushLeavingMainRow(y)
	}
}

// pushLeavingMainRow は、主画面を出る y 行目を、書かれたときのままの行（wholeMainRow）にして scrollback に入れる。
// いまの幅と違う幅で書かれた行は、その幅を覚えておき、字にするときに使う（moveLeftLines）。
func (e *SnapshotEmulator) pushLeavingMainRow(y int) {
	kept := e.scrs[0].scrollback
	kept.Push(e.wholeMainRow(y))
	if width := e.widthMainRowWasWrittenAt(y); width != e.Width() {
		if e.leftLineWidths == nil {
			e.leftLineWidths = make(map[int]int)
		}
		e.leftLineWidths[len(kept.lines)-1] = width
	}
}

func (e *SnapshotEmulator) lastMainRowWithText() int {
	main := &e.scrs[0]
	for y := main.buf.Height() - 1; y >= 0; y-- {
		if line := e.wholeMainRow(y); line != nil && !main.isLineEmpty(line) {
			return y
		}
	}
	return -1
}

// keepLeavingLine keeps top, the row scrollUpAtBottom is about to blank, when it leaves the top of the main screen.
func (e *SnapshotEmulator) keepLeavingLine(top uv.Line, regionTop int) {
	if e.leavingLines && e.scr == &e.scrs[0] && regionTop == 0 {
		e.pushLeavingMainRow(regionTop)
	}
}

// TextLine は、画面の1行の字である（TakeLeftLines、MainScreenLines）。
type TextLine struct {
	// Text は、行の字である。行末の空白は除く。画面を狭めて切れた右の字も含む（sshc_resized_rows.go）。
	Text string
	// Columns は、行の頭から Text の最後の字までの桁数である。字の幅は、エミュレーターが数えたものである
	// （sshc_cell_width.go）。
	Columns int
	// Width は、行が書かれた画面の幅である。行が画面にあるあいだに幅が変わっても、プログラムがその行を描き直す
	// までは、変わる前の幅である。行の右端までの空いた桁の数は、この幅で数える。
	Width int
	// StartsWide は、行が1桁に入らない字で始まるかである。
	StartsWide bool
	// WrapGap は、行の最後の桁が、右端に入らない幅2の字が次の行へ移ったために空いた桁（wrapGapCell）かである。
	// その桁は字の間の空白ではない。行は次の行へ続いている。
	WrapGap bool
}

// textLineOf は、width 桁の画面に書かれた行 line の字である。scrollback に入った行は、行末の空いたマスを落として
// あるので、width より短いことがある。書かれたあとで広げた画面にある行は、width より長い。
func textLineOf(line uv.Line, width int) TextLine {
	var text strings.Builder
	pendingBlanks, columns := 0, 0
	for index := range line {
		cell := &line[index]
		switch {
		case cell.IsZero():
		case cell.Equal(&uv.EmptyCell) || isWrapGap(cell):
			pendingBlanks++
		default:
			for ; pendingBlanks > 0; pendingBlanks-- {
				text.WriteByte(' ')
			}
			text.WriteString(cell.Content)
			columns = index + max(cell.Width, 1)
		}
	}
	return TextLine{
		Text:       text.String(),
		Columns:    columns,
		Width:      width,
		StartsWide: len(line) > 0 && line[0].Width > 1,
		WrapGap:    width > 0 && len(line) >= width && isWrapGap(&line[width-1]),
	}
}

// LeftLine は、主画面から流れた1行である（TakeLeftLines）。
type LeftLine struct {
	TextLine
	// Repeats は、この行のすぐあとに、同じ行がさらに何行流れたかである。画面より長い REP は同じ行を何度も
	// 流すので、エミュレーターはそれを1行ずつ持たずに数える（sshc_repeat.go）。
	Repeats int
}

// TakeLeftLines returns the lines that left the main screen since the last call, oldest first.
func (e *SnapshotEmulator) TakeLeftLines() []LeftLine {
	e.moveLeftLines()
	left := e.left
	e.left = nil
	return left
}

// moveLeftLines は、主画面の scrollback に入った行を、字にして left へ移す。
func (e *SnapshotEmulator) moveLeftLines() {
	kept := e.scrs[0].scrollback
	if kept == nil || len(kept.lines) == 0 {
		return
	}
	for index, line := range kept.lines {
		width, resized := e.leftLineWidths[index]
		if !resized {
			width = e.Width()
		}
		e.left = append(e.left, LeftLine{TextLine: textLineOf(line, width)})
	}
	kept.Clear()
	clear(e.leftLineWidths)
}

// Write は、エミュレーターの Write である。流れた行を残すエミュレーターは、出力を区切って読み、区切るたびに
// 流れた行を移す。1回の読み取りでも、画面を何度も流す出力（SU を並べる）は、そのバイト数より多くの行を流す。
func (e *SnapshotEmulator) Write(output []byte) (int, error) {
	if !e.leavingLines {
		return e.readOutput(output)
	}
	pieceBytes := max(1, leavingLinesCapacity/2/leavingLinesPerByte(e.Height()))
	for start := 0; start < len(output); {
		end := pieceEnd(output, start+pieceBytes)
		if _, err := e.readOutput(output[start:end]); err != nil {
			return start, err
		}
		e.moveLeftLines()
		start = end
	}
	return len(output), nil
}

// WriteString は Write と同じである。Emulator の WriteString は、区切らない Emulator の Write を呼ぶ。
func (e *SnapshotEmulator) WriteString(output string) (int, error) {
	return e.Write([]byte(output))
}

// pieceEnd は、output を from より後ろで区切る位置を返す。readOutput は、読み終えるときに組み立て中の字を
// 書き出すので、字に続きうるバイト（UTF-8 の2バイト目より後ろや、結合文字）の前では区切らない。ASCII の
// バイトはどれも、前の字に続かない。pieceExtensionLimit バイトのうちに ASCII のバイトが無ければ、そこで区切る。
// パーサーは字の途中の状態を次の Write へ持ち越すので、そのとき割れるのは、区切りをまたぐ字のまとまり（結合文字を
// 付けた字など）だけである。
func pieceEnd(output []byte, from int) int {
	limit := min(len(output), from+pieceExtensionLimit)
	for end := from; end < limit; end++ {
		if output[end] < utf8.RuneSelf {
			return end
		}
	}
	return limit
}

// MainScreenRowsWithText is how many rows from the top of the main screen hold text: the lines that must leave it
// before anything shown after them.
func (e *SnapshotEmulator) MainScreenRowsWithText() int {
	return e.lastMainRowWithText() + 1
}

// MainScreenLines returns the text of the main screen's rows down to the last one with text, without trailing spaces:
// what is still shown when the log ends.
func (e *SnapshotEmulator) MainScreenLines() []TextLine {
	last := e.lastMainRowWithText()
	lines := make([]TextLine, 0, last+1)
	for y := 0; y <= last; y++ {
		lines = append(lines, textLineOf(e.wholeMainRow(y), e.widthMainRowWasWrittenAt(y)))
	}
	return lines
}
