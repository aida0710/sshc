package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。カーソルを左の余白へ戻すときに、行を変えない。上流は、
// IL（CSI Ps L）と DL（CSI Ps M）のあとと、原点モード（?6h）のときの CR で、カーソルを左の余白へ戻すときに、行を
// 上下の余白の上端からの数として数え直す。余白の上端が画面の頭でないと、カーソルがその行数だけ下へ動き、続く出力が
// 下の行に書かれる。

import (
	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/ansi"
)

// keepTheCursorRowWhenReturningToTheLeftMargin は、IL・DL・CR を扱う。行の動かし方は上流と同じである。
func (e *SnapshotEmulator) keepTheCursorRowWhenReturningToTheLeftMargin() {
	// 上流と同じに、行を動かしたときだけ、カーソルを左の余白へ戻す。カーソルが余白の外にあれば、行も動かない。
	afterMovingLines := func(moved bool) {
		if moved {
			e.scr.setCursor(e.scr.scroll.Min.X, e.scr.cur.Y, false)
		}
	}
	e.RegisterCsiHandler('L', func(params ansi.Params) bool {
		count, _, _ := params.Param(0, 1)
		afterMovingLines(e.scr.InsertLine(count))
		return true
	})
	e.RegisterCsiHandler('M', func(params ansi.Params) bool {
		count, _, _ := params.Param(0, 1)
		afterMovingLines(e.scr.DeleteLine(count))
		return true
	})
	e.registerCcHandler(ansi.CR, func() bool {
		e.returnToTheLeftMargin()
		return true
	})
}

// returnToTheLeftMargin は、上流の carriageReturn と同じ桁へカーソルを戻す。原点モードか、カーソルが余白の中なら
// 左の余白、そうでなければ画面の左端である。行は変えない。
func (e *SnapshotEmulator) returnToTheLeftMargin() {
	x, y := e.scr.CursorPosition()
	left := 0
	if region := e.scr.ScrollRegion(); e.isModeSet(ansi.DECOM) || uv.Pos(x, y).In(region) {
		left = region.Min.X
	}
	e.scr.setCursor(left, y, false)
	e.atPhantom = false
}
