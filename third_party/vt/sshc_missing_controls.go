package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。xterm.js が扱い、上流が扱わない制御を足す。

import "github.com/charmbracelet/x/ansi"

// takeControlsUpstreamLacks は、SCORC（CSI u）と NEL（ESC E と、C1 の NEL）を扱う。
func (e *SnapshotEmulator) takeControlsUpstreamLacks() {
	// xterm.js は、SCORC も DECRC も同じ処理で、保存したカーソルを戻す。
	e.RegisterCsiHandler('u', func(ansi.Params) bool {
		e.restoreCursor()
		return true
	})
	nextLine := func() bool {
		e.atPhantom = false
		e.wrapToNextRow()
		return true
	}
	e.RegisterEscHandler('E', nextLine)
	e.registerCcHandler(ansi.NEL, nextLine)
}
