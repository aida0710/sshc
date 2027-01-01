package terminal

import "time"

// leftoverModeReset は、終わったプログラムが有効にしたままのターミナルのモードを戻し、実行中だったコマンドの終了を
// 伝える列である。
//
// 切断で終わったプログラムは、マウスの報告を止めるといった後始末の列を送れない。
// そのままだと再接続した新しいシェルに、マウスの動きが「35;12;40M」のような文字で届く。
// プロセスの世代が終わるたびにこの列を出力へ足す。出力の一部なので、あとからアタッチして
// はじめから再生したブラウザも、つながっていたブラウザと同じ状態になる。
//
// 画面の内容とスクロールバックは消さないので、全体のリセット（RIS）は使わない。
// xterm.jsでの効き方は web/src/terminal/leftoverModeReset.test.ts が
// testdata/leftover-mode-reset.json の同じ列で確かめる。
const leftoverModeReset = "" +
	// VT320のステータス行へ書いている途中で終わったプログラムのあとも、ここから先が画面に
	// 届くよう、まずステータス行を抜けて（DECSASD 0）消す（DECSSDT 0）。xterm.jsは知らない
	// 列なので、画面の側が出力から抜き出して扱う（web/src/terminal/statusLine.ts）。
	"\x1b[0$}\x1b[0$~" +
	// 代替画面を抜けて、スクロールバックのある通常の画面へ戻る。?1049lは抜けたあとに
	// 通常の画面で保存したカーソル位置へ戻す。すでに通常の画面にいるときに古い位置へ
	// 飛ばないよう、先にDECSC（ESC 7）で今の位置を保存する。保存先は画面ごとに別なので、
	// 代替画面にいたときは?1049hで保存した位置へ戻る。
	"\x1b7\x1b[?1049l" +
	// マウスの報告の方式と形式のすべて。
	"\x1b[?9;1000;1002;1003;1005;1006;1015;1016l" +
	// フォーカスの報告、bracketed paste、貼り付けの知らせ（mode 5522、
	// web/src/terminal/kittyClipboard.ts）。新しいシェルは要るなら自分で有効にし直す。
	"\x1b[?1004;2004;5522l" +
	// 同期出力。DECSTRでも戻るが、DECRSTでないとxterm.jsが止めていた描画を再開しない。
	"\x1b[?2026l" +
	// kitty keyboard protocolのフラグを0にする。残るとシェルへCtrl+CがCSI uの形で届く。
	// 先に積まれた分より多くpopしてスタックを空にする。残すと、次のシェルでpushしていない
	// プログラムがpopしたときに、終わったプログラムのフラグへ戻る。99は、xterm.jsが画面ごとに
	// 持つスタックの上限（16）より大きい数である。
	"\x1b[<99u\x1b[=0;1u" +
	// DECSTR: 文字の属性、スクロール範囲、カーソルの表示、カーソルキーとキーパッドのモード、
	// 書記素クラスタ（mode 2027、web/src/terminal/graphemeClusterMode.ts）。
	// xterm.jsでは、代替画面の側に残したkitty keyboard protocolのフラグとスタックもここで戻る。
	"\x1b[!p" +
	// 終了コードの無いOSC 133;D。実行中のコマンドは、シェルごと止まると終わりの印が出ない。足さないと、画面は
	// そのコマンドを実行中のまま出すか、次のシェルの最初のOSC 133;Dを付けて「成功」と出す。実行中のコマンドが
	// 無ければ、画面はこれを無視する。画面が印を受けるのは通常の画面だけなので、代替画面を抜けたあとに置く
	// （web/src/terminal/commandBlocks.ts）。
	"\x1b]133;D\a"

// endOfProcessOutput は、at に終わったシェルのプロセスの出力の最後へ足す列である。最後のOSC 133;Dには、ほかの
// OSC 133;Dと同じく時刻を付ける（command_times.go）。付けないと、次のシェルの最初のOSC 133;Dの時刻が、終わらなかった
// コマンドの終わりの時刻になる。
func endOfProcessOutput(at time.Time) []byte {
	return appendCommandTime([]byte(leftoverModeReset), commandTime{kind: 'D', at: at})
}
