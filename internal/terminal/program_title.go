package terminal

import (
	"regexp"
	"strings"
	"time"
	"unicode"
)

// 一覧とペインの名前を、前面のプログラムから決める。既定では「プログラム ~/フォルダ」と出す（作った名前。Rex の
// 「Prefer generated titles」と同じ）。ユーザーが付けた名前と、走っているプログラムが自分で送った名前（Claude Code の
// 「✳ …」、vim）は、そのまま出す。ただし、会話の題名がまだ無い Claude Code は、どれも同じ名前を送るので、作った
// 名前に替える。シェルがプロンプトで送った名前（`aida@r100: ~`）より作った名前を先に出すかは、設定で選ぶ。
// 選ばないときは、シェルの名前の前に走っているコマンドの名前を足す（「sleep · aida@r100: ~」）。名前を前に置くのは、
// 一覧の幅で後ろが切れても、何が動いているかが残るようにするためである。

// runningCommandTitleDelay は、コマンドの名前を出すまでに、そのコマンドが動いている
// べき長さである。`ls` のようにすぐ終わるコマンドで、名前がちらつかないようにする。
const runningCommandTitleDelay = time.Second

// runningCommandTitleSeparator は、コマンドの名前とシェルが送ったタイトルのあいだに置く。
const runningCommandTitleSeparator = " · "

// shownTitle は、一覧とペインに出す名前と、その出どころである。
type shownTitle struct {
	text   string
	source TitleSource
	// program は、名前の横にアイコンを出すプログラムの名前である。分からなければ ""。
	program string
	// directory は、source が TitleProgram のとき、プログラムの名前の後ろに淡く出すフォルダである。
	directory string
}

// showsRunningCommand は、設定がペイン名に前面のプログラムを出すことを許しているかである。
// 許していないときも、タイトルを送ったのがどのプログラムかは覚えておく（acceptTitle）。
// 設定を戻したときに、すぐ正しい名前を出すためである。
func (s *Session) showsRunningCommand() bool {
	return s.runningCommandTitle == nil || s.runningCommandTitle()
}

// prefersGeneratedTitle は、シェルが送った名前より、作った名前を先に出すかである。
func (s *Session) prefersGeneratedTitle() bool {
	return s.preferGeneratedTitle == nil || s.preferGeneratedTitle()
}

// foregroundProgram は、前面のプログラムを Process に聞く。
func (s *Session) foregroundProgram() (ForegroundProgram, bool) {
	process, connected := s.connectedProcess()
	reporter, ok := process.(ForegroundReporter)
	if !connected || !ok {
		return ForegroundProgram{}, false
	}
	return reporter.ForegroundProgram()
}

// connectedProcess は、セッションの Process と、それがいまつながっていて前面を聞けるかを返す。Process に聞く
// ことはシステムコールになるので、Session.mutex を放してから聞く。
func (s *Session) connectedProcess() (Process, bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.process, s.state == StateConnected && s.exited == nil && !s.stoppedLocked()
}

// promptTitleShape は、シェルがプロンプトで自動で送る名前の形である。`user@host: dir`（Debian と Ubuntu の bash の
// 既定）、`user@host:dir`（oh-my-zsh）、フォルダだけ（fish）。
var promptTitleShape = regexp.MustCompile(`^(?:[\w.-]+@[\w.-]+: ?)?[~/]\S*$`)

// isPromptTitle は、名前がシェルがプロンプトで自動で送る形かを返す。この形の名前だけを、作った名前に替える。
// シェルに送らせた名前（`printf '\e]0;deploy\a'`）は、ユーザーがわざわざ付けた名前なので残す。
func isPromptTitle(title string) bool {
	if _, ok := workingDirectoryFromTitle(title); ok {
		return true
	}
	return promptTitleShape.MatchString(title)
}

const (
	// claudeCodeProgram は、前面の Claude Code を読んだときのプログラムの名前である。画面は、これを「Claude Code」と出す。
	claudeCodeProgram = "claude"
	// untitledClaudeCode は、Claude Code が、会話の題名がまだ無いあいだに送る名前である（2.1.357 で確認）。前に印が
	// 付き（✳、作業中は点字の模様）、題名が決まると、同じ形で題名を送る。
	untitledClaudeCode = "Claude Code"
)

// isUntitledClaudeCode は、名前が、会話の題名がまだ無い Claude Code の送ったものかを返す。
func isUntitledClaudeCode(title string) bool {
	return strings.TrimLeftFunc(title, func(character rune) bool { return !unicode.IsLetter(character) }) == untitledClaudeCode
}

// shownTitleLocked は、一覧とペインに出す名前を返す。known は、前面のプログラム program が分かったかである。home は、
// セッションのユーザーのホームフォルダ（homeDirectory）で、分からなければ ""。
func (s *Session) shownTitleLocked(program ForegroundProgram, known bool, home string) shownTitle {
	plain := shownTitle{text: s.title, source: s.titleSource}
	if !known {
		return plain
	}
	commandShown := !program.AtPrompt && program.Running >= runningCommandTitleDelay
	name := program.Shell
	if commandShown {
		name = program.Name
	}
	plain.program = name
	// tmux を開いた接続では、シェルの代わりに tmux のクライアントが前面にいる。「tmux ~」より接続名のほうが分かる。
	if s.titlePinned || name == "" || openedTmuxSession(s.process) {
		return plain
	}
	if title := s.shell.title; title != "" {
		group := s.shell.titleSender.group
		// 送り主がまだ分からないときは、プロンプトの形ならシェルと見る。プロンプトのたびに届くので、分かるまで待つと、
		// コマンドを打つたびに名前が入れ替わって見える。
		fromShell := group == 0 || group == reportSenderUnresolved && isPromptTitle(title)
		leftByEarlierProgram := group > 0 && !(commandShown && group == program.Group)
		switch {
		case leftByEarlierProgram:
			// 終わったプログラムの名前は、作った名前に替える。
		case !fromShell && program.Name == claudeCodeProgram && isUntitledClaudeCode(title):
			// どの Claude Code も同じ名前を送るので、作った名前に替え、フォルダで見分けられるようにする。起動した
			// 直後は name がまだシェルなので、待たずに Claude Code の名前にする。
			name = claudeCodeProgram
		case !fromShell:
			// 走っているプログラムが自分で付けた名前は、そのまま出す。送り主が分かるまでも、届いた名前を出す。
			return plain
		case !s.prefersGeneratedTitle():
			if commandShown {
				plain.text = name + runningCommandTitleSeparator + title
			}
			return plain
		case !isPromptTitle(title):
			return plain
		}
	}
	// シェルが名前を送っていない、前に動いたプログラムの名前が残っているだけ、会話の題名がまだ無い Claude Code、
	// シェルがプロンプトで送った名前より作った名前を先に出す、のどれか。
	return s.generatedTitleLocked(name, program.Directory, home)
}

// generatedTitleLocked は、「プログラム ~/フォルダ」の名前を作る。前面のプログラムのフォルダが分からなければ、
// シェルが最後に報告したフォルダを、ホームフォルダ home の下なら ~ で始めて使う。どちらも無ければ、プログラムの
// 名前だけにする。
func (s *Session) generatedTitleLocked(name, directory, home string) shownTitle {
	if directory == "" {
		directory = HomeRelativeDirectory(s.workingDirectory, home)
	}
	// 接続先から読んだフォルダは、制御文字や向きを変える文字で、別の名前に見せかけられる。
	if !isDirectoryText(directory) {
		directory = ""
	}
	text := name
	if directory != "" {
		text += " " + directory
	}
	return shownTitle{text: text, source: TitleProgram, program: name, directory: directory}
}
