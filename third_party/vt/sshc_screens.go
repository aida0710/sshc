package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。画面の切り替え（?47、?1047、?1049）と原点モード（?6）で、
// カーソルを xterm.js と同じに動かす。
//
// xterm.js は、代替画面へ入るとき、カーソルをその位置のまま引き継ぎ、代替画面をそのときの背景色で埋める。出るときは、
// 代替画面のカーソルを通常の画面へ引き継ぐ。?1049 は、入る前にカーソルを保存し、出たあとで戻す。通常の画面で
// ?1049l を受けても、保存したカーソルを戻す。上流は、入るときにカーソルを左上へ動かして既定の色で消し、出るときは
// 通常の画面のカーソルを入ったときのままにする。?47 は扱わない。
//
// 原点モードを切り替えると、xterm.js はカーソルを原点へ動かす。上流は動かさない。
//
// xterm.js は、左右の余白のモード（DECLRMM、?69）を持たない。上流はこのモードの間、CSI Pl ; Pr s を左右の余白の
// 設定（DECSLRM）として受け、カーソルを左上へ動かす。ここでモードを受けなければ、同じシーケンスは xterm.js と同じに
// カーソルの保存（SCOSC）になる。

import "github.com/charmbracelet/x/ansi"

// DEC のモードの番号である。?47 は、上流（ansi）に名前が無い。
const (
	modeOrigin              = 6
	modeAlternateScreen47   = 47
	modeLeftRightMargins    = 69
	modeAlternateScreen1047 = 1047
	modeAlternateScreen1049 = 1049
)

// switchScreensAsXtermJSDoes は、DEC のモードの設定（CSI ? Pm h）とリセット（CSI ? Pm l）のうち、画面の切り替えと
// 原点モードを扱い、左右の余白のモードを受けない。ほかのモードは、1つずつ上流の処理に回す。
func (e *SnapshotEmulator) switchScreensAsXtermJSDoes() {
	for final, set := range map[byte]bool{'h': true, 'l': false} {
		e.RegisterCsiHandler(ansi.Command('?', 0, final), func(params ansi.Params) bool {
			for _, param := range params {
				switch mode := param.Param(-1); mode {
				case modeAlternateScreen47, modeAlternateScreen1047, modeAlternateScreen1049:
					e.showAlternateScreen(set, mode == modeAlternateScreen1049)
				case modeOrigin:
					e.handleMode(ansi.Params{param}, set, false)
					e.setCursorPosition(0, 0)
				case modeLeftRightMargins:
				default:
					e.handleMode(ansi.Params{param}, set, false)
				}
			}
			return true
		})
	}
}

// showAlternateScreen は、shown なら代替画面へ入り、そうでなければ通常の画面へ戻る。withSavedCursor（?1049）なら、
// 入る前にカーソルを保存し、戻ったあとで保存したカーソルを戻す。
func (e *SnapshotEmulator) showAlternateScreen(shown, withSavedCursor bool) {
	main, alternate := &e.scrs[0], &e.scrs[1]
	if shown && withSavedCursor {
		e.saveCursor()
	}
	switch {
	case shown && e.scr == main:
		alternate.cur = main.cur
		e.scr = alternate
		alternate.FillArea(alternate.blankCell(), alternate.Bounds())
	case !shown && e.scr == alternate:
		// ペンもカーソルの見た目も、xterm.js では画面ごとに持たない。
		main.cur = alternate.cur
		e.scr = main
	}
	// 右端での折り返しの待ちも、カーソルと一緒に引き継ぐ。
	if !shown && withSavedCursor {
		e.restoreCursor()
	}
	if e.cb.AltScreen != nil {
		e.cb.AltScreen(e.scr == alternate)
	}
}
