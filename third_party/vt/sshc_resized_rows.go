package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。画面の幅を変えると、上流の Resize は行の右を切るか、
// 空いたマスを足す。流れた行を残すエミュレーター（セッションのログ）は、幅が変わる前から画面にある行について、
// 変わる前の幅と、狭めて切れたマスを持っておき、行が画面を出るときに、書かれたときのままの行として返す。字は
// プログラムが書いたもので、ブラウザのターミナルも、狭めた画面に行を折り返し直して残す。
//
// 折り返し直した行を画面に挿すことはしない。シェルは、大きさが変わると自分の行を、狭める前に数えた行数だけ上へ
// 戻って描き直す。そのあいだに行が増えていると、描き直しは途中の行から始まり、上に古い行が残る。そこで画面は
// 上流と同じに切ったままにし、切れたマスは画面の外に置く。

import (
	"slices"
	"strings"

	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/ansi"
)

// rowBeforeResize は、幅が変わる前から主画面にあり、そのあとプログラムが描き直していない行の、変わる前の姿である。
type rowBeforeResize struct {
	// width は、行が書かれたときの画面の幅である。0 なら、行は今の幅で書かれている。
	width int
	// cut は、画面を狭めたときに行の右から切れたマスである。
	cut []uv.Cell
}

// rememberRowsBeforeTheWidthChanges は、主画面を width 桁にする前に、字のある行のいまの幅を覚える。狭めるなら、
// width 桁目から右のマスも覚える。行末の空いたマスは持たない。すでに切れたマスを持つ行は、その前に足すので、
// 空いたマスも位置を保つために持つ。
func (e *SnapshotEmulator) rememberRowsBeforeTheWidthChanges(width int) {
	main := &e.scrs[0]
	if !e.leavingLines || width <= 0 || width == main.Width() {
		return
	}
	rows := main.buf.Lines
	for y, row := range rows {
		var before rowBeforeResize
		if e.resizedRows != nil {
			before = e.resizedRows[y]
		}
		if before.width == 0 {
			if main.isLineEmpty(row) {
				continue
			}
			before.width = len(row)
		}
		if width < len(row) {
			cut := row[width:]
			if before.cut == nil {
				cut = cut[:lengthWithoutTrailingBlanks(cut)]
			}
			if len(cut) > 0 {
				before.cut = append(slices.Clone(cut), before.cut...)
			}
		}
		if e.resizedRows == nil {
			e.resizedRows = make([]rowBeforeResize, len(rows))
		}
		e.resizedRows[y] = before
	}
}

// lengthWithoutTrailingBlanks は、cells の、最後の字までのマスの数である。幅2の字で終わるなら、その右半分の
// マスまでを数える。
func lengthWithoutTrailingBlanks(cells []uv.Cell) int {
	for index := len(cells) - 1; index >= 0; index-- {
		cell := &cells[index]
		if cell.IsZero() || cell.Equal(&uv.EmptyCell) {
			continue
		}
		return min(index+max(cell.Width, 1), len(cells))
	}
	return 0
}

// resizedRowsFollowTheResize は、Resize のあとに、resizedRows を主画面の行数に合わせる。previousWidth 桁より
// 広げたときは、切れたマスを、広がった分だけ行に戻す。書かれたときの幅に戻り、切れたマスも無くなった行は、
// いまの画面の行と同じなので、覚えておかない。
func (e *SnapshotEmulator) resizedRowsFollowTheResize(previousWidth int) {
	if e.resizedRows == nil {
		return
	}
	rows := e.scrs[0].buf.Lines
	resizedRows := make([]rowBeforeResize, len(rows))
	copy(resizedRows, e.resizedRows)
	e.resizedRows = resizedRows
	for y, row := range rows {
		before := &resizedRows[y]
		if previousWidth < len(row) && before.cut != nil {
			returned := copy(row[previousWidth:], before.cut)
			before.cut = before.cut[returned:]
			if len(before.cut) == 0 {
				before.cut = nil
			}
		}
		if before.cut == nil && before.width == len(row) {
			before.width = 0
		}
	}
	e.stopKeepingResizedRowsWhenNoneAreLeft()
}

// stopKeepingResizedRowsWhenNoneAreLeft は、覚えている行が無くなったら resizedRows を nil に戻す。字を書くたびに
// 通る forgetRowBeforeResize が、nil かどうかだけを見て戻れるようにする。
func (e *SnapshotEmulator) stopKeepingResizedRowsWhenNoneAreLeft() {
	if !slices.ContainsFunc(e.resizedRows, isRemembered) {
		e.resizedRows = nil
	}
}

// isRemembered は、before が、幅が変わる前の行を覚えているかを返す。
func isRemembered(before rowBeforeResize) bool { return before.width != 0 }

// wholeMainRow は、主画面の y 行目のマスに、狭めて切れたマスを続けたものである。
func (e *SnapshotEmulator) wholeMainRow(y int) uv.Line {
	row := e.scrs[0].buf.Line(y)
	if e.resizedRows == nil || y >= len(e.resizedRows) || e.resizedRows[y].cut == nil {
		return row
	}
	return append(slices.Clone(row), e.resizedRows[y].cut...)
}

// widthMainRowWasWrittenAt は、主画面の y 行目が書かれたときの画面の幅である。
func (e *SnapshotEmulator) widthMainRowWasWrittenAt(y int) int {
	if e.resizedRows == nil || y >= len(e.resizedRows) || e.resizedRows[y].width == 0 {
		return e.Width()
	}
	return e.resizedRows[y].width
}

// resizedRowsScrollUp は、主画面の first 行目から past 行目の手前までを1行上へ流したときに、覚えている行を画面の
// 行と一緒に動かす。first 行目は画面を出て、最後の行は新しい空の行になる。
func (e *SnapshotEmulator) resizedRowsScrollUp(first, past int) {
	if e.resizedRows == nil || e.scr != &e.scrs[0] {
		return
	}
	copy(e.resizedRows[first:past-1], e.resizedRows[first+1:past])
	e.resizedRows[past-1] = rowBeforeResize{}
}

// resizedRowsLeaveTheTop は、主画面の上の count 行が画面を出たときに、覚えている行を画面の行と一緒に上へ詰める。
func (e *SnapshotEmulator) resizedRowsLeaveTheTop(count int) {
	if e.resizedRows == nil {
		return
	}
	remaining := copy(e.resizedRows, e.resizedRows[min(count, len(e.resizedRows)):])
	clear(e.resizedRows[remaining:])
}

// forgetRowBeforeResize は、主画面の y 行目について覚えていることを捨てる。プログラムがその行に字を書いたか、
// 行のマスを消したか、ずらしたときに呼ぶ。そのあとの行はいまの幅で描き直されたもので、変わる前の幅も、狭める前の
// 続きも、もう行のものではない。同じ字を書き直しただけでも捨てる。シェルは、大きさが変わると、行を消さずに
// 頭から書き直すことがあり、続きは次の行に改めて書かれる。字を書くたびに通るので、覚えている行が無ければ、
// ここで戻る。
func (e *SnapshotEmulator) forgetRowBeforeResize(y int) {
	if e.resizedRows != nil {
		e.forgetRowsBeforeResize(y, y+1)
	}
}

// forgetRowsBeforeResize は、主画面の first 行目から past 行目の手前までについて覚えていることを捨てる。別画面を
// 表示しているときの出力は、主画面の行を変えないので、捨てない。
func (e *SnapshotEmulator) forgetRowsBeforeResize(first, past int) {
	first, past = max(first, 0), min(past, len(e.resizedRows))
	if e.scr != &e.scrs[0] || first >= past || !slices.ContainsFunc(e.resizedRows[first:past], isRemembered) {
		return
	}
	clear(e.resizedRows[first:past])
	e.stopKeepingResizedRowsWhenNoneAreLeft()
}

// csiFinalsThatLeaveRows は、行のマスを変えない CSI の終端である: カーソルの移動、タブ、色、モード、問い合わせ、
// カーソルの保存と復元、余白。REP（b）は字を書くので、書いた行は putCell と putNarrowCell が捨てる。
const csiFinalsThatLeaveRows = "ABCDEFGHIZ`abcdefghlmnpqrstu"

// forgetRowsACsiDrawsOn は、CSI が主画面の行を変える前に、変わる行について覚えていることを捨てる。行の中を
// 消すかずらすもの（EL・ECH・ICH・DCH）はカーソルの行を、ED は消す行を捨てる。行を変えないと分かっている終端
// （csiFinalsThatLeaveRows）のほかは、行を動かすもの（IL・DL・SU・SD）も、知らないものも、どの行が変わるかを
// 追わずに全部捨てる。捨てれば上流と同じ行に戻るだけで、別の行の続きが付くことは無い。
func (e *SnapshotEmulator) forgetRowsACsiDrawsOn(command ansi.Cmd, params ansi.Params) {
	if e.resizedRows == nil || e.scr != &e.scrs[0] {
		return
	}
	y := e.scr.cur.Y
	switch final := command.Final(); final {
	case 'K', 'X', '@', 'P':
		e.forgetRowBeforeResize(y)
	case 'J':
		switch mode, _, _ := params.Param(0, 0); mode {
		case 0:
			e.forgetRowsBeforeResize(y, len(e.resizedRows))
		case 1:
			e.forgetRowsBeforeResize(0, y+1)
		case 2:
			// 画面を消す前に、行を書かれたときのまま流す（NewLeavingLinesEmulator）。捨てるのはそのあとである。
		default:
			e.resizedRows = nil
		}
	default:
		if !strings.ContainsRune(csiFinalsThatLeaveRows, rune(final)) {
			e.resizedRows = nil
		}
	}
}

// escFinalsThatLeaveRows は、行のマスを変えない ESC の終端である: カーソルの保存と復元、キーパッドのモード、
// タブ位置、文字の集合の切り替え、ST。
const escFinalsThatLeaveRows = "78=>HNOno|}~\\"

// charsetDesignationIntermediates は、文字の集合を指定する ESC の中間バイトである。指定は行を変えない。
const charsetDesignationIntermediates = "()*+-./"

// forgetRowsAnEscDrawsOn は、ESC が主画面の行を変える前に、覚えていることを捨てる。RIS は、別画面を表示して
// いても主画面を消す。行を変えないと分かっているもののほかは、全部捨てる（forgetRowsACsiDrawsOn と同じ）。
func (e *SnapshotEmulator) forgetRowsAnEscDrawsOn(command ansi.Cmd) {
	if e.resizedRows == nil {
		return
	}
	final, intermediate := command.Final(), command.Intermediate()
	if final == 'c' && intermediate == 0 {
		e.resizedRows = nil
		return
	}
	if e.scr != &e.scrs[0] {
		return
	}
	leavesRows := strings.ContainsRune(escFinalsThatLeaveRows, rune(final))
	if intermediate != 0 {
		leavesRows = strings.ContainsRune(charsetDesignationIntermediates, rune(intermediate))
	}
	if !leavesRows {
		e.resizedRows = nil
	}
}

// forgetRowsAControlDrawsOn は、制御文字が主画面の行を変える前に、覚えていることを捨てる。カーソルを動かすだけの
// ものと、何もしないものは捨てない。改行（LF・VT・FF）は、余白の下の行なら scrollUpAtBottom が行を流し、
// 覚えている行も一緒に動かす（resizedRowsScrollUp）。ほか（C1 の IND・NEL・RI など）は全部捨てる。
func (e *SnapshotEmulator) forgetRowsAControlDrawsOn(code byte) {
	if e.resizedRows == nil || e.scr != &e.scrs[0] {
		return
	}
	switch code {
	case ansi.NUL, ansi.ENQ, ansi.BEL, ansi.BS, ansi.HT, ansi.LF, ansi.VT, ansi.FF, ansi.CR, ansi.SO, ansi.SI, ansi.DEL:
	default:
		e.resizedRows = nil
	}
}
