package vt

// sshc がこのパッケージの写しに足したもの（README.sshc.md）。REP（CSI Ps b）を、画面の大きさまでの仕事で描く。

import "github.com/charmbracelet/x/ansi"

// repeatSettlingRows は、REP が打つ同じ字で画面の行が埋まりきるのに、画面の高さより多く要る行の数である。
// 今の行の残りに1行、余白の中の行を流しきるのに1行、余裕に1行を見ている。
const repeatSettlingRows = 3

// repeatPreviousCharacterOnScreen は、REP を、直前の字を Ps 回打つのと同じに描く。上流は回数のとおりに1字ずつ
// 打つので、短い出力でも、画面の大きさに関わらず多くの字を書く。エンジンはセッションのロックを持ったまま出力を
// 読むので、画面が変わらない分は打たない（putRepeated）。上流の handleGrapheme は、折り返しで流すたびに余白の中の
// マスを1つずつ動かすので、字は putNarrowCell と putGrapheme で書く。
//
// くり返すのは、すぐ前に字を書いたときだけである。xterm.js は、制御文字やエスケープシーケンスを受けると直前の字を
// 忘れ、REP 自身のあとも忘れる。上流は、最後に書いた1バイトの字をいつまでも覚えていて、ほかの字はくり返さない。
func (e *SnapshotEmulator) repeatPreviousCharacterOnScreen(params ansi.Params) bool {
	count, _, _ := params.Param(0, 1)
	if count <= 0 || !e.printedJust {
		return true
	}
	// 上流と同じく、最後の1字は書かずに持っておく。続く結合文字がその字に付くためである。
	if cluster, width := e.lastCluster, e.lastClusterWidth; cluster != "" {
		e.putRepeated(count-1, max(e.Width()/width, 1), func() { e.putGrapheme(cluster, width) })
		e.grapheme = append(e.grapheme, cluster...)
		return true
	}
	character := e.lastChar
	if character == 0 {
		return true
	}
	// 1バイトの字は、文字の集合で写したものを書く。
	content := string(character)
	if mapped, ok := e.mappedCharacter(content, 0); ok {
		content = mapped
	}
	put := func() { e.putNarrowCell(content) }
	if e.inserting {
		// 挿入モードでは、くり返す字も、行の残りを右へずらしてから入る。
		put = func() { e.putGrapheme(content, 1) }
	}
	e.putRepeated(count-1, e.Width(), put)
	e.print(character)
	return true
}

// putRepeated は、1行に perRow 個入る字を put で count 回書くのと同じ画面にする。
func (e *SnapshotEmulator) putRepeated(count, perRow int, put func()) {
	written, skippedRows := repeatedCellsOnScreen(count, perRow, e.Height())
	if skippedRows == 0 {
		for range written {
			put()
		}
		return
	}
	// 減らした行のそれぞれで流れたはずの行は、最後の1行分を書くあいだに流れる行と同じである。1行分の字では
	// 折り返しは1度なので、流れるのは多くて1行である。
	for range written - perRow {
		put()
	}
	e.moveLeftLines()
	for range perRow {
		put()
	}
	if kept := e.scrs[0].scrollback; kept != nil && len(kept.lines) > 0 {
		e.moveLeftLines()
		e.left[len(e.left)-1].Repeats += skippedRows
	}
}

// repeatedCellsOnScreen は、1行に width 個入る同じ字を画面に cells 回書くのと同じ画面になる、書く字の数と、減らした
// 行の数を返す。画面を埋めるより多く書くと、書いている行と余白の中の行はどれも同じ字で埋まり、そこからは width 字
// ごとに同じ画面に戻る（1行流れ、新しい行がまた同じ字で埋まる）。そのため、埋めきるのに足りる字数より多い分は、
// width 字の倍数だけ減らしてよい。
func repeatedCellsOnScreen(cells, width, height int) (written, skippedRows int) {
	settled := width * (height + repeatSettlingRows)
	if width <= 0 || cells <= settled {
		return cells, 0
	}
	skippedRows = (cells - settled) / width
	return cells - skippedRows*width, skippedRows
}
