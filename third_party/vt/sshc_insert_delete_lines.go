package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。IL（CSI Ps L）と DL（CSI Ps M）のあとのカーソルを、同じ行に
// 残す。上流は、行を入れるか消したあと、カーソルを左の余白へ戻すときに、行を上下の余白の上端からの数として数え直す。
// 余白の上端が画面の頭でないと、カーソルがその行数だけ下へ動き、続く出力が下の行に書かれる。

import "github.com/charmbracelet/x/ansi"

// keepTheCursorRowWhenInsertingAndDeletingLines は、IL と DL を扱う。行の動かし方は上流と同じである。
func (e *SnapshotEmulator) keepTheCursorRowWhenInsertingAndDeletingLines() {
	// 上流と同じに、行を動かしたときだけ、カーソルを左の余白へ戻す。カーソルが余白の外にあれば、行も動かない。
	returnToTheLeftMargin := func(moved bool) {
		if moved {
			e.scr.setCursor(e.scr.scroll.Min.X, e.scr.cur.Y, false)
		}
	}
	e.RegisterCsiHandler('L', func(params ansi.Params) bool {
		count, _, _ := params.Param(0, 1)
		returnToTheLeftMargin(e.scr.InsertLine(count))
		return true
	})
	e.RegisterCsiHandler('M', func(params ansi.Params) bool {
		count, _, _ := params.Param(0, 1)
		returnToTheLeftMargin(e.scr.DeleteLine(count))
		return true
	})
}
