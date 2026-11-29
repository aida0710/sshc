package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。EL（CSI K）と ED（CSI J）が消す範囲を、xterm.js に
// そろえる。
//
// 右端で折り返しを待っているとき、xterm.js はカーソルを右端のマスの外に置いたまま消す。カーソルから右を消す EL 0・
// ED 0 では、カーソルの行は何も消えず、待ちも続く。上流はカーソルを右端のマスに置いているので、そのマスの字を消し、
// EL 0 では待ちもやめる。色付きの出力（grep --color など）は色を戻すたびに EL 0 を出すので、行が右端でちょうど
// 終わると、その行の最後の字が消える。
//
// 画面の頭からカーソルまでを消す ED 1 では、上流はカーソルの行をすべて消す。
//
// 消す範囲の端で半分だけ消える幅2の字は、xterm.js（BufferLine の replaceCells）では残った半分も消したマスになる。
// 上流は、残った半分を、消える字の見た目の空白にする。

import (
	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/ansi"
)

// eraseWhatXtermJSErases は、消す範囲が xterm.js と違う EL と ED を扱い、ECH・EL・ED が半分だけ消す幅2の字を先に
// 消しておく。ほかは上流の処理に回す。
func (e *SnapshotEmulator) eraseWhatXtermJSErases() {
	e.RegisterCsiHandler('X', func(params ansi.Params) bool {
		count, _, _ := params.Param(0, 1)
		x, y := e.scr.CursorPosition()
		// 回数は、boundCountsByTheScreen が画面の幅までにしている。0 は 1 として扱う（上流の eraseCharacter）。
		e.eraseWideCharactersCutBy(y, x, x+max(count, 1))
		return false
	})
	e.RegisterCsiHandler('K', func(params ansi.Params) bool {
		selected, _, _ := params.Param(0, 0)
		// 待っている間の EL 0 は、何も消さない。
		if e.atPhantom && selected == 0 {
			return true
		}
		e.eraseWideCharactersCutByErasing(selected)
		return false
	})
	e.RegisterCsiHandler('J', func(params ansi.Params) bool {
		selected, _, _ := params.Param(0, 0)
		x, y := e.scr.CursorPosition()
		blank := e.scr.blankCell()
		switch {
		case e.atPhantom && selected == 0:
			e.scr.FillArea(blank, uv.Rect(0, y+1, e.Width(), e.Height()-y-1))
		case selected == 1:
			e.eraseWideCharactersCutByErasing(selected)
			e.scr.FillArea(blank, uv.Rect(0, 0, e.Width(), y))
			e.scr.FillArea(blank, uv.Rect(0, y, x+1, 1))
		default:
			e.eraseWideCharactersCutByErasing(selected)
			return false
		}
		return true
	})
}

// eraseWideCharactersCutByErasing は、EL と ED の selected（0 はカーソルから右、1 は左からカーソルまで）がカーソルの
// 行で半分だけ消す幅2の字を、先に消す。行のすべてを消す 2 と 3 は、字を半分にしない。
func (e *SnapshotEmulator) eraseWideCharactersCutByErasing(selected int) {
	x, y := e.scr.CursorPosition()
	switch selected {
	case 0:
		e.eraseWideCharactersCutBy(y, x, e.Width())
	case 1:
		e.eraseWideCharactersCutBy(y, 0, x+1)
	}
}

// eraseWideCharactersCutBy は、y 行目の from から to の手前までを消すと半分だけ消える幅2の字を、消したマスにする。
// そのあと上流がその範囲を消しても、消える字の見た目の空白は残らない。
func (e *SnapshotEmulator) eraseWideCharactersCutBy(y, from, to int) {
	rows := e.scr.buf.Lines
	if y < 0 || y >= len(rows) {
		return
	}
	row := rows[y]
	blank := e.scr.erasedCell()
	for _, edge := range []int{from, to} {
		// 端のマスが右半分なら、その字は端をまたいでいる。
		if edge > 0 && edge < len(row) && row[edge].IsZero() && row[edge-1].Width > 1 {
			row[edge-1], row[edge] = blank, blank
		}
	}
}

// erasedCell は、消したマスである。そのときの背景色の空白になる。
func (s *Screen) erasedCell() uv.Cell {
	if cell := s.blankCell(); cell != nil {
		return *cell
	}
	return uv.EmptyCell
}
