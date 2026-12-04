package terminal

import "strings"

// Gemini CLI は、状態を OSC 7501 で送らず、ウィンドウのタイトル（OSC 0）で知らせる。v0.25.0 からで、形は
// packages/cli/src/utils/windowTitle.ts の computeTerminalTitle が決める。タイトルは、印1つと空白2つで始まり、
// 状態と、括弧に入れたフォルダの名前が続く（「✋  Action Required (sshc)」）。全体を空白で 80 文字に埋めるが、
// 一覧の名前（MaxTitle）はそれより短いので、ここに届くタイトルは後ろが切れていることがある。そのため先頭だけで
// 見分ける。印と空白2つで始まるタイトルを、ほかのプログラムが送ることはまず無い。前面のプログラムの名前は
// 使えない。Gemini CLI は node で動き、SSH の接続先では名前を調べられないためである。

// geminiCLITitleShape は、Gemini CLI のタイトルの先頭と、それが言う状態である。
type geminiCLITitleShape struct {
	prefix string
	state  ProgramStatusState
}

// geminiCLITitleShapes は、記録にするタイトルである。無いタイトルは、Gemini CLI が何もしていないか、Gemini CLI の
// ものではない。「◇  Ready」も無い。Ready は、作業を終えたときにも、取り消したときや許可を断ったときにも、
// 起動したときにも出るので、完了とは言えない。
var geminiCLITitleShapes = []geminiCLITitleShape{
	// ツールを使う許可、ask_user の問い、出力のあと 30 秒黙った（入力を待っているらしい）シェルのどれかである。
	// どれなのかはタイトルから分からないので、種類は付けない。
	{prefix: "✋  Action Required", state: ProgramStatusBlocked},
	// 出力を出さないシェルのコマンドを待っている（v0.27.0 から）。
	{prefix: "⏲  Working…", state: ProgramStatusWorking},
	// 「Working…」か、考えていることの見出し（設定の ui.showStatusInTitle）である。
	{prefix: "✦  ", state: ProgramStatusWorking},
}

// geminiCLITitleState は、タイトルが、Gemini CLI が働いているか待っていると言っていれば、その状態を返す。
func geminiCLITitleState(title string) (ProgramStatusState, bool) {
	for _, shape := range geminiCLITitleShapes {
		if strings.HasPrefix(title, shape.prefix) {
			return shape.state, true
		}
	}
	return "", false
}
