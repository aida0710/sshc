package terminal

import "time"

// Gemini CLI がタイトルで知らせる状態（gemini_cli_title.go）を、OSC 7501 の記録1つとして持つ。あとはその記録が、
// プログラムが送った記録と同じように働く。セッションの一覧にも、通知にも出る。

const (
	// geminiCLITitleRecordID は、タイトルから読んだ状態を入れておく記録の ID である。
	geminiCLITitleRecordID = "sshc-gemini-cli-title"
	// geminiCLIApp は、その記録に付ける名前である。Gemini CLI は自分で名乗らない。名前を付けないと、親の記録
	// （根の記録）の名前を引き継ぎ、前に動いていたプログラムの名前が出てしまう。
	geminiCLIApp = "gemini-cli"
)

// noteGeminiCLITitleLocked は、記録を、タイトルが言っているとおりにする。Gemini CLI のタイトルでなければ記録を
// 捨てる。Gemini CLI は、終わるときにタイトルを空にする。
func (s *Session) noteGeminiCLITitleLocked(title string) {
	state, reported := geminiCLITitleState(title)
	switch {
	case !reported:
		s.programStatus.clear(geminiCLITitleRecordID)
	case s.programStatus.byID[geminiCLITitleRecordID].State != state:
		// 状態が変わったときだけ入れる。画面は Version で、まだ見ていない待ちを見分ける。タイトルが変わるたびに
		// （考えていることの見出しが変わるたびに）入れ直すと、Version が増え続ける。
		s.programStatus.apply(programStatusReport{
			id:     geminiCLITitleRecordID,
			status: ProgramStatus{State: state, App: geminiCLIApp},
		}, time.Now())
	}
	s.reportBlockedProgramLocked()
}
