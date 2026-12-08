package terminal

import (
	"bytes"
	"context"
	"regexp"
	"slices"
	"strings"

	"sshc/internal/claudecode"
)

// ProgramLaunch は、前のシェルで走っていたプログラムを、同じ会話で起動し直すのに要るものである。プログラムが
// 走っているあいだにエンジンが探しておく（program_launch_lookup.go）。
type ProgramLaunch struct {
	// Conversation は、続ける会話の番号である。空なら、走っていたフォルダの最後の会話から続ける。
	Conversation string
	// Flags は、起動に付け直すフラグの語である。プログラムが付け直してよいと決めたものだけを持つ。
	Flags []string
}

// resumableProgram は、やめたところから続けられるプログラム1つの扱い方である。
type resumableProgram struct {
	// name は、ユーザーが知っているプログラムの名前である。
	name string
	// command は、走っていたフォルダで打ち込むと、launch の会話を続けるコマンドを組み立てる。
	command func(launch ProgramLaunch) string
	// accepts は、前のエンジンの記録から読んだ launch を、このプログラムのものとして使ってよいかを返す。記録の
	// 中身はシェルに打ち込むので、組み立てるときに作る形と同じものだけを受け付ける。
	accepts func(launch ProgramLaunch) bool
	// find は、セッションの前面で走っているこのプログラムの launch を探す。
	find func(ctx context.Context, session *Session) (ProgramLaunch, error)
}

// プログラムの走っていたシェルが新しいシェルに替わると、そのプログラムは無くなる。ただし、やめたところから
// 続けられるものがある。resumablePrograms は、それらを、OSC 7501 で名乗る名前で挙げる。Codex CLI や Gemini CLI を
// 足すときは、ここに名前と、コマンドの組み立て方と、走っているものの探し方を足す。
var resumablePrograms = map[string]resumableProgram{
	// Claude Code は、起動から終了まで記録を持ち続ける（2.1.304 で確認）。
	"claude-code": {name: "Claude Code", command: claudeCodeCommand, accepts: acceptsClaudeCodeLaunch, find: findClaudeCodeLaunch},
}

// claudeCodeCommand は、launch の会話で Claude Code を起動するコマンドである。会話の番号が分からなければ、
// 走っていたフォルダの最後の会話を続ける。
func claudeCodeCommand(launch ProgramLaunch) string {
	words := []string{"claude", "--continue"}
	if claudecode.IsConversationID(launch.Conversation) {
		words = []string{"claude", "--resume", launch.Conversation}
	}
	for _, word := range claudecode.ResumeFlags(launch.Flags) {
		words = append(words, commandWord(word))
	}
	return strings.Join(words, " ")
}

func acceptsClaudeCodeLaunch(launch ProgramLaunch) bool {
	return (launch.Conversation == "" || claudecode.IsConversationID(launch.Conversation)) &&
		slices.Equal(claudecode.ResumeFlags(launch.Flags), launch.Flags)
}

// findClaudeCodeLaunch は、前面の Claude Code の会話の番号と、付け直すフラグを探す。会話の番号が分からないものは、
// 見つからなかったものとする。
func findClaudeCodeLaunch(ctx context.Context, session *Session) (ProgramLaunch, error) {
	foreground, err := session.ForegroundClaudeCode(ctx)
	if err != nil {
		return ProgramLaunch{}, err
	}
	if foreground.Resumption.Conversation == "" {
		return ProgramLaunch{}, claudecode.ErrNoTranscript
	}
	return ProgramLaunch{Conversation: foreground.Resumption.Conversation, Flags: foreground.Resumption.Flags}, nil
}

// plainCommandWord は、どのログインシェル（sh 系、fish、PowerShell）でも、引用符なしでそのままの語になる形である。
var plainCommandWord = regexp.MustCompile(`^[A-Za-z0-9._:/@=-]+$`)

// commandWord は、word を、打ち込むコマンドの1語にする。プログラムが付け直すと決めた語は、単引用符を含まない。
// それ以外の記号（opus[1m] の角かっこ）は、zsh などが別の意味に読むので、単引用符で囲む。
func commandWord(word string) string {
	if plainCommandWord.MatchString(word) {
		return word
	}
	return "'" + word + "'"
}

// ValidProgramLaunch は、前のエンジンの記録から読んだ program と launch を、このエンジンが起動し直せるかを返す。
func ValidProgramLaunch(program string, launch ProgramLaunch) bool {
	resumable, known := resumablePrograms[program]
	return known && resumable.accepts(launch)
}

// ResumableProgramName は、OSC 7501 の名前 program の、ユーザーが知っている名前である。起動し直せないものなら ""。
func ResumableProgramName(program string) string {
	return resumablePrograms[program].name
}

// ResumeHint は、起動し直すプログラムについて、セッションの View が伝えることである。
type ResumeHint struct {
	// Program は、ユーザーが知っているプログラムの名前である。
	Program string
	// Command は、新しいシェルに打ち込むものである。
	Command string
}

// resumableApp は、記録の中の、起動し直せるプログラムの名前を返す。無ければ ""。
func (r *programStatusRecords) resumableApp() string {
	for id := range r.byID {
		app := r.appOf(id)
		if _, resumable := resumablePrograms[app]; resumable {
			return app
		}
	}
	return ""
}

// noteProgramToResumeLocked は、新しい process が古いものに替わるときに呼ぶ。そのとき記録は、そこで何が
// 走っていたかをまだ言っている。前のエンジンの記録が挙げたプログラム（Spec.ResumeProgram）は、新しいシェルが
// 立ち上がるまで残す。
//
// まだ待っている案内はそのままにする。無くなったシェルは何も走らせておらず、それが報告したのはログインした
// 場所である。1度も動かなかったシェルも、プログラムについて何も言わない。1行の `cd dir && claude` では、
// dir を報告するプロンプトが出ないためである。
func (s *Session) noteProgramToResumeLocked() {
	if s.resumeProgram != "" {
		return
	}
	if app := s.programStatus.resumableApp(); app != "" {
		s.resumeProgram = app
		s.resumeLaunch = s.launchLookup.launchOf(app)
		s.resumeDirectory = ""
		s.resumeStartsInDirectory = false
		if s.workingDirectory != s.shell.startDirectory {
			s.resumeDirectory = s.workingDirectory
		}
	}
}

// resumeHintLocked は、新しいシェルに打ち込めるようになったあと、1回押すだけでプログラムを起動し直す方法を
// 伝える。フォルダをもとに続きを探すプログラムは、ほかの場所で走らせると、続けるものを見つけられず、その
// フォルダを信頼するかを尋ねる。そのため、フォルダが分からなければ、announceProgramToResume が書くものしか
// 出さない。
func (s *Session) resumeHintLocked() *ResumeHint {
	program, resumable := resumablePrograms[s.resumeProgram]
	if !resumable || s.state != StateConnected {
		return nil
	}
	command, inItsDirectory := s.resumeCommandLocked(program.command(s.resumeLaunch))
	if !inItsDirectory {
		return nil
	}
	return &ResumeHint{Program: program.name, Command: command}
}

// resumeCommandLocked は、打ち込むコマンドと、それがプログラムの走っていたフォルダで走るかを返す。そのフォルダで
// 走らせるには、フォルダが分かっていて、どのログインシェルでも同じ書き方で書けなければならない。再起動の
// あとに開き直したセッションは、はじめからそこで始まる。
func (s *Session) resumeCommandLocked(command string) (typed string, inItsDirectory bool) {
	if s.resumeStartsInDirectory {
		return command, true
	}
	if s.resumeDirectory == "" {
		return command, false
	}
	change, ok := ChangeRemoteDirectoryCommand(s.resumeDirectory)
	if !ok {
		return command, false
	}
	return change + " && " + command, true
}

// announceProgramToResume は、プログラムを起動し直す方法を、新しいシェルのターミナルに書く。出力と一緒に
// 残るので、どのブラウザでも、View の案内が消えたあとでも、同じように読める。
func (s *Session) announceProgramToResume() {
	s.mutex.Lock()
	announcement := s.resumeAnnouncementLocked()
	s.mutex.Unlock()
	if announcement != "" {
		s.publish([]byte(announcement))
	}
}

func (s *Session) resumeAnnouncementLocked() string {
	program, resumable := resumablePrograms[s.resumeProgram]
	if !resumable || s.state != StateConnected {
		return ""
	}
	command, inItsDirectory := s.resumeCommandLocked(program.command(s.resumeLaunch))
	// コマンドの前後の空白は、ターミナルからコマンドだけを選んでコピーしやすいように残す。
	howToResume := "再開するには "
	if !inItsDirectory {
		howToResume = "再開するには、実行していたフォルダで "
	}
	return "\r\n[sshc] 前のシェルで" + program.name + "を実行していました。" + howToResume + command + " を実行してください。\r\n"
}

// forgetProgramToResumeOnEnter は、ユーザーが新しいシェルで何かを実行したら、案内を捨てる。案内は役目を終えたか、
// ユーザーが別のことを選んだ。数えるのは Enter だけである。ターミナルの自動の返事も入力として届くためである。
func (s *Session) forgetProgramToResumeOnEnter(input []byte) {
	if bytes.IndexByte(input, '\r') < 0 {
		return
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	// 案内のコマンドは、プログラムを起動するのと同じ行でシェルを移動させる。シェルには、移動を報告する
	// プロンプトが出ない。
	if hint := s.resumeHintLocked(); hint != nil && s.resumeDirectory != "" && bytes.Contains(input, []byte(hint.Command)) {
		s.workingDirectory = s.resumeDirectory
	}
	s.forgetProgramToResumeLocked()
}

// forgetProgramToResumeLocked は、起動し直すのを待っているプログラムを捨てる。
func (s *Session) forgetProgramToResumeLocked() {
	s.resumeProgram, s.resumeDirectory = "", ""
	s.resumeLaunch = ProgramLaunch{}
	s.restartProgramOnConnect = false
}

// programToResumeLocked は、次のエンジンへの記録に書くものである。今走っているプログラムか、まだ起動し直しを
// 待っているプログラムと、その起動し直し方を返す。
func (s *Session) programToResumeLocked() (string, ProgramLaunch) {
	if app := s.programStatus.resumableApp(); app != "" {
		return app, s.launchLookup.launchOf(app)
	}
	return s.resumeProgram, s.resumeLaunch
}

// takeProgramRestartLocked は、開き直したセッションの最初のシェルに、プログラムを起動し直すコマンドを打ち込むなら、
// そのコマンドを返す。案内は、打ち込めたときに forgetRestartedProgram が捨てる。打ち込むのは、ユーザーが開き直すときに選んだときだけで、走っていた
// フォルダで始まり、続ける会話の番号が分かっているときに限る。番号は、エンジンがプログラムを前面に見つけたときに
// 記録に入り、シェルのプロンプトに戻ると消えるので、ユーザーがやめたプログラムを起動しないで済む。番号の分からない
// ものは、やめたかどうかも分からないので、打ち込まずに案内する。試すのは1度だけである。
func (s *Session) takeProgramRestartLocked() string {
	if !s.restartProgramOnConnect {
		return ""
	}
	s.restartProgramOnConnect = false
	hint := s.resumeHintLocked()
	if hint == nil || !s.resumeStartsInDirectory || s.resumeLaunch.Conversation == "" {
		return ""
	}
	return hint.Command
}

// forgetRestartedProgram は、起動し直すコマンド restart を generation のシェルに打ち込めたら、待っている案内を
// 捨てる。打ち込んだコマンドはシェルが表示するので、同じことをカードで言わない。
func (s *Session) forgetRestartedProgram(generation uint64, restart string) {
	if restart == "" {
		return
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.generation == generation {
		s.forgetProgramToResumeLocked()
	}
}
