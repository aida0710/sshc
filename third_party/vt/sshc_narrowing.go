package vt

import (
	uv "github.com/charmbracelet/ultraviolet"
)

// wrapMainRowsAgainForNarrowing は、セッションのログ用の画面を width 桁に狭める前に、主画面の行のうち入りきらない
// ものを、xterm.js と同じに下の行へ折り返し直す。上流の Resize は新しい右端の外を切るので、画面に映っていた値の
// 後ろがログから消え、残った頭だけでは伏せられなかった。
//
// xterm.js は、右端で折り返してつながった行をつないでから折り返し直し、カーソルのある行（とそこへ折り返して
// きた行）は、プログラムが描き直すので触らない（reflowCursorLine が無効）。このエミュレーターは折り返したかを
// 持たないので、右端まで字のある行に字のある行が続けば、折り返してつながったものとみなす（rowGroupEnd）。
// 足した行の分は、カーソルより下の空いた行を先に捨て、足りなければ上の行を流す。xterm.js も、画面がまだ流れて
// いなければ下の行を捨て、流れていれば上の行をスクロールバックへ送る。
func (e *SnapshotEmulator) wrapMainRowsAgainForNarrowing(width int) {
	screen := &e.scrs[0]
	oldWidth := screen.Width()
	if width <= 0 || width >= oldWidth {
		return
	}
	// 流れた行を、これまでに流れた行のあとに並べる。
	e.moveLeftLines()
	rows := screen.buf.Lines
	wrapped := make([]uv.Line, 0, len(rows))
	// firstWrappedRow は、元の行が wrapped の何行目に移るかである。折り返し直した行は、その最初の行に移る。
	firstWrappedRow := make([]int, len(rows))
	for start := 0; start < len(rows); {
		end := rowGroupEnd(rows, start, oldWidth, screen.cur.Y)
		group := rows[start:end]
		holdsCursor := start <= screen.cur.Y && screen.cur.Y < end
		if holdsCursor || (len(group) == 1 && visibleColumns(group[0]) <= width) {
			for offset, row := range group {
				firstWrappedRow[start+offset] = len(wrapped)
				wrapped = append(wrapped, row)
			}
		} else {
			for offset := range group {
				firstWrappedRow[start+offset] = len(wrapped)
			}
			wrapped = append(wrapped, rowsOfWidth(cellsOfRowGroup(group, oldWidth), width, oldWidth)...)
		}
		start = end
	}
	cursorRow := firstWrappedRow[screen.cur.Y]
	// 足した行の分を、カーソルより下の空いた行から捨てる。
	for len(wrapped) > len(rows) && len(wrapped)-1 > cursorRow && screen.isLineEmpty(wrapped[len(wrapped)-1]) {
		wrapped = wrapped[:len(wrapped)-1]
	}
	// まだ多ければ、上の行を流す。流れた行は、新しい幅で読む。カーソルより下に字のある行が多く残るときは、
	// 収まらない下の行を捨てる。
	scrolled := max(min(len(wrapped)-len(rows), cursorRow), 0)
	for _, row := range wrapped[:scrolled] {
		e.left = append(e.left, LeftLine{TextLine: textLineOf(row[:width], width)})
	}
	copy(rows, wrapped[scrolled:])
	screen.cur.Y = cursorRow - scrolled
	screen.saved.Y = max(firstWrappedRow[screen.saved.Y]-scrolled, 0)
}

// rowGroupEnd は、start 行目から、右端で折り返してつながった行の次の行の番号を返す。width 桁の行が右端まで
// 字のある行か、右端が、幅2の字が次の行へ移って空いた桁なら、次の行へ続いているとみなす。ただし字の無い行へは
// 続かない（右端まで字を書いて改行し、空の行を出したもの）。カーソルの行は、字が無くても続く。bash は、入力が
// 右端をちょうど埋めると空白を書いて折り返させ、カーソルを次の行の頭に置く。右端までちょうど字を書いて改行した
// 行も続くとみなすので、狭めると、次の行の字がその行の続きに並ぶ。字は欠けない。
func rowGroupEnd(rows []uv.Line, start, width, cursorRow int) int {
	end := start + 1
	for end < len(rows) && reachesRightEdge(rows[end-1], width) && (visibleColumns(rows[end]) > 0 || end == cursorRow) {
		end++
	}
	return end
}

// reachesRightEdge は、width 桁の行 row の右端まで字があるか、右端が、幅2の字が次の行へ移って空いた桁かを返す。
func reachesRightEdge(row uv.Line, width int) bool {
	return len(row) >= width && (visibleColumns(row) >= width || isWrapGap(&row[width-1]))
}

// visibleColumns は、行 row の、空白でない最後の字の右までの桁数である。行末の空白は、ペンの色が付いていても
// 数えない。xterm.js も、消したマスは数えない。プログラムが書いた空白と消したマスは、ここでは見分けがつかない。
func visibleColumns(row uv.Line) int {
	for index := len(row) - 1; index >= 0; index-- {
		cell := &row[index]
		if cell.Content != "" && cell.Content != " " {
			return index + max(cell.Width, 1)
		}
	}
	return 0
}

// cellsOfRowGroup は、右端で折り返してつながった width 桁の行 group のマスを、1行につないで返す。最後の行は
// 字のあるところまでにし、幅2の字が移って空いた右端の桁（wrapGapCell）は入れない。
func cellsOfRowGroup(group []uv.Line, width int) []uv.Cell {
	var cells []uv.Cell
	for index, row := range group {
		end := width
		switch {
		case index == len(group)-1:
			end = visibleColumns(row)
		case isWrapGap(&row[width-1]):
			end = width - 1
		}
		cells = append(cells, row[:end]...)
	}
	return cells
}

// rowsOfWidth は、つないだマス cells を width 桁ずつの行に分け、それぞれ rowLength 桁の行にして返す。幅2の字が
// 右端をまたぐときは、xterm.js と同じにその字を次の行へ送り、空いた右端の桁を wrapGapCell にする。
func rowsOfWidth(cells []uv.Cell, width, rowLength int) []uv.Line {
	var rows []uv.Line
	for start := 0; start < len(cells) || len(rows) == 0; {
		end := min(start+width, len(cells))
		gap := end < len(cells) && end-1 > start && cells[end-1].Width > 1
		if gap {
			end--
		}
		row := make(uv.Line, rowLength)
		for column := range row {
			row[column] = uv.EmptyCell
		}
		copy(row, cells[start:end])
		if gap {
			row[end-start] = wrapGapCell(uv.Style{}, uv.Link{})
		}
		rows = append(rows, row)
		start = end
	}
	return rows
}
