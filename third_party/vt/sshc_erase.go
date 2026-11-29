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

import (
	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/ansi"
)

// eraseWhatXtermJSErases は、消す範囲が xterm.js と違う EL と ED を扱う。ほかは上流の処理に回す。
func (e *SnapshotEmulator) eraseWhatXtermJSErases() {
	e.RegisterCsiHandler('K', func(params ansi.Params) bool {
		selected, _, _ := params.Param(0, 0)
		// 待っている間の EL 0 は、何も消さない。
		return e.atPhantom && selected == 0
	})
	e.RegisterCsiHandler('J', func(params ansi.Params) bool {
		selected, _, _ := params.Param(0, 0)
		x, y := e.scr.CursorPosition()
		blank := e.scr.blankCell()
		switch {
		case e.atPhantom && selected == 0:
			e.scr.FillArea(blank, uv.Rect(0, y+1, e.Width(), e.Height()-y-1))
		case selected == 1:
			e.scr.FillArea(blank, uv.Rect(0, 0, e.Width(), y))
			e.scr.FillArea(blank, uv.Rect(0, y, x+1, 1))
		default:
			return false
		}
		return true
	})
}
