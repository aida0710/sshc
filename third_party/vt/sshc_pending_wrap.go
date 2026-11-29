package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。右端で折り返しを待つ（atPhantom）のをやめるところを、
// xterm.js にそろえる。xterm.js は、行を差し込む・消す IL・DL、逆の改行 RI、カーソルの復元（DECRC、SCORC、?1048l、
// ?1049l）を受けると、先にカーソルを右端のマスへ戻す（InputHandler の _restrictCursor）ので、次の字は次の行へ
// 折り返さない。上流はどれも待ちを残すので、次の字を次の行に書き、IL と RI のあとでは別の行の字を上書きする。
// ICH・DCH の待ちは shiftCells がやめる。
//
// カーソルから右を消す EL 0・ED 0 は逆で、xterm.js は待ちを続ける。待っている間のカーソルは右端のマスの外に
// あるので、カーソルの行は何も消えない。上流はカーソルを右端のマスに置いているので、そのマスの字を消す。

import (
	uv "github.com/charmbracelet/ultraviolet"
	"github.com/charmbracelet/x/ansi"
)

// stopWaitingToWrapAsXtermJSDoes は、IL・DL・RI・DECRC・SCORC・?1048l・?1049l を受けたとき、上流の処理の前に
// 折り返しの待ちをやめる。上流の処理には、そのまま回す。
func (e *SnapshotEmulator) stopWaitingToWrapAsXtermJSDoes() {
	stopWaiting := func() bool {
		e.atPhantom = false
		return false
	}
	// SCORC（CSI u）は上流が扱わない。カーソルは戻らず、待ちだけをやめる。
	for _, command := range []int{'L', 'M', 'u'} {
		e.RegisterCsiHandler(command, func(ansi.Params) bool { return stopWaiting() })
	}
	for _, command := range []int{'M', '8'} {
		e.RegisterEscHandler(command, stopWaiting)
	}
	e.registerCcHandler(ansi.RI, stopWaiting)
	e.RegisterCsiHandler(ansi.Command('?', 0, 'l'), func(params ansi.Params) bool {
		for _, param := range params {
			if restoresTheCursor(param.Param(-1)) {
				e.atPhantom = false
			}
		}
		return false
	})
}

// restoresTheCursor は、DEC のモード mode をリセットすると、保存したカーソルを戻すかを返す。?47l と ?1047l は
// 代替画面から戻るだけで、xterm.js も待ちを残す。
func restoresTheCursor(mode int) bool {
	return mode == ansi.ModeSaveCursor.Mode() || mode == ansi.ModeAltScreenSaveCursor.Mode()
}

// keepTheLastColumnWhenErasingFromTheCursor は、右端で折り返しを待っているときの EL 0（CSI K）と ED 0（CSI J）を扱う。
// EL 0 は何も消さず、ED 0 はカーソルの行より下の行だけを消す。どちらも待ちを続ける。待っていないときと、行の頭から
// 消す 1、行や画面のすべてを消す 2・3 は、上流の処理に回す。
func (e *SnapshotEmulator) keepTheLastColumnWhenErasingFromTheCursor() {
	erasesFromTheCursor := func(params ansi.Params) bool {
		selected, _, _ := params.Param(0, 0)
		return e.atPhantom && selected == 0
	}
	e.RegisterCsiHandler('K', erasesFromTheCursor)
	e.RegisterCsiHandler('J', func(params ansi.Params) bool {
		if !erasesFromTheCursor(params) {
			return false
		}
		_, y := e.scr.CursorPosition()
		e.scr.FillArea(e.scr.blankCell(), uv.Rect(0, y+1, e.Width(), e.Height()-y-1))
		return true
	})
}
