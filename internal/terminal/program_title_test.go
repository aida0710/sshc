package terminal

import (
	"testing"
	"time"
)

// foregroundStub は、名前に要る範囲での、シェルの Process である。前面のプログラムを返すか、分からないと返す。
// これらの試験は、Process のほかのメソッドを呼ばない。
type foregroundStub struct {
	Process
	program ForegroundProgram
	known   bool
	// observedAt は、前面を読んだ時刻を固定する。ゼロなら聞かれた時刻（ローカルの PTY と同じ）。
	observedAt time.Time
}

func (p *foregroundStub) ForegroundProgram() (ForegroundProgram, bool) {
	program := p.program
	program.ObservedAt = p.observedAt
	if program.ObservedAt.IsZero() {
		program.ObservedAt = time.Now()
	}
	return program, p.known
}

func (p *foregroundStub) atPrompt(directory string) {
	p.program, p.known = ForegroundProgram{Group: 100, Name: "bash", Shell: "bash", AtPrompt: true, Directory: directory}, true
}

func (p *foregroundStub) runs(group int, name string) {
	p.program = ForegroundProgram{Group: group, Name: name, Shell: "bash", Directory: p.program.Directory}
	p.known = true
}

// keepsRunning は、前面のプログラムを、さらに長く走らせる。
func (p *foregroundStub) keepsRunning(duration time.Duration) { p.program.Running += duration }

func (p *foregroundStub) returnsToPrompt() { p.atPrompt(p.program.Directory) }

type shellForTitle struct {
	session *Session
	process *foregroundStub
}

func newShellForTitle() *shellForTitle {
	shell := &shellForTitle{process: &foregroundStub{}}
	shell.process.atPrompt("~/src")
	shell.session = &Session{
		id: "s1", kind: KindShell, title: "bash", fallbackTitle: "bash",
		generation: 1, state: StateConnected, buffer: NewRing(32), process: shell.process,
	}
	shell.session.recomputeTitleLocked()
	return shell
}

func (shell *shellForTitle) wait(duration time.Duration) { shell.process.keepsRunning(duration) }

func (shell *shellForTitle) presentation() Presentation { return shell.session.View().Presentation }

func (shell *shellForTitle) title() string { return shell.presentation().DisplayTitle }

func TestShellAtThePromptIsNamedAfterItselfAndItsFolder(t *testing.T) {
	shell := newShellForTitle()
	shell.session.acceptTitle(1, "aida@r100: ~/src")
	got := shell.presentation()
	if got.DisplayTitle != "bash ~/src" || got.TitleSource != TitleProgram || got.Program != "bash" || got.Directory != "~/src" {
		t.Fatalf("presentation at the prompt = %+v, want bash and its folder in place of the shell's title", got)
	}
}

func TestCommandRunningASecondTakesTheNameAndShortOnesNeverShow(t *testing.T) {
	shell := newShellForTitle()
	shell.process.runs(4242, "sleep")
	shell.wait(runningCommandTitleDelay / 2)
	if got := shell.title(); got != "bash ~/src" {
		t.Fatalf("title half a second into sleep = %q, want the shell's name until it has run a second", got)
	}
	shell.wait(runningCommandTitleDelay)
	if got := shell.presentation(); got.DisplayTitle != "sleep ~/src" || got.Program != "sleep" {
		t.Fatalf("presentation while sleep runs = %+v", got)
	}
	shell.process.returnsToPrompt()
	if got := shell.title(); got != "bash ~/src" {
		t.Fatalf("title back at the prompt = %q", got)
	}
}

func TestTitleTheRunningProgramSentIsShownAsItIs(t *testing.T) {
	shell := newShellForTitle()
	shell.session.acceptTitle(1, "aida@r100: ~/projects/sshc")
	shell.process.runs(5000, "claude")
	shell.session.acceptTitle(1, "✳ API認証の修正")
	shell.wait(runningCommandTitleDelay)
	got := shell.presentation()
	if got.DisplayTitle != "✳ API認証の修正" || got.TitleSource != TitleTerminal || got.Program != "claude" {
		t.Fatalf("presentation while Claude Code runs = %+v, want its own title with its icon", got)
	}
}

func TestClaudeCodeWithoutAConversationTitleIsToldApartByItsFolder(t *testing.T) {
	for _, title := range []string{"✳ Claude Code", "⠐ Claude Code", "Claude Code"} {
		shell := newShellForTitle()
		shell.process.runs(5000, "claude")
		shell.session.acceptTitle(1, title)
		shell.wait(runningCommandTitleDelay)
		got := shell.presentation()
		if got.TitleSource != TitleProgram || got.Program != "claude" || got.Directory != "~/src" {
			t.Errorf("presentation of Claude Code titled %q = %+v, want the program and its folder", title, got)
		}
	}
}

func TestTitleThatOnlyMentionsClaudeCodeIsShownAsItIs(t *testing.T) {
	shell := newShellForTitle()
	shell.process.runs(5000, "claude")
	shell.session.acceptTitle(1, "✳ Claude Codeの設定を直す")
	shell.wait(runningCommandTitleDelay)
	if got := shell.presentation(); got.TitleSource != TitleTerminal {
		t.Fatalf("presentation = %+v, want the title of the conversation", got)
	}
}

func TestTitleAnEarlierProgramLeftGivesWayAtThePrompt(t *testing.T) {
	shell := newShellForTitle()
	shell.process.runs(5000, "claude")
	shell.session.acceptTitle(1, "✳ API認証の修正")
	shell.process.returnsToPrompt()
	if got := shell.title(); got != "bash ~/src" {
		t.Fatalf("title at the prompt after Claude Code = %q, want the shell's name rather than what Claude Code left", got)
	}
}

func TestPinnedTitleStaysAndStillNamesTheProgramForItsIcon(t *testing.T) {
	shell := newShellForTitle()
	if err := shell.session.Rename("build"); err != nil {
		t.Fatal(err)
	}
	shell.process.runs(4242, "make")
	shell.wait(runningCommandTitleDelay)
	got := shell.presentation()
	if got.DisplayTitle != "build" || got.TitleSource != TitleUser || got.Program != "make" {
		t.Fatalf("pinned presentation while make runs = %+v", got)
	}
}

func TestSettingCanKeepTheShellsTitleWithTheRunningCommandInFront(t *testing.T) {
	shell := newShellForTitle()
	shell.session.preferGeneratedTitle = func() bool { return false }
	shell.session.acceptTitle(1, "aida@r100: ~")
	if got := shell.title(); got != "aida@r100: ~" {
		t.Fatalf("title at the prompt = %q, want the shell's title", got)
	}
	shell.process.runs(4242, "sleep")
	shell.wait(runningCommandTitleDelay)
	if got := shell.presentation(); got.DisplayTitle != "sleep · aida@r100: ~" || got.TitleSource != TitleTerminal {
		t.Fatalf("presentation while sleep runs = %+v", got)
	}
}

func TestShellThatSendsNoTitleIsNamedAfterItsProgramEvenWithoutPreferringIt(t *testing.T) {
	shell := newShellForTitle()
	shell.session.preferGeneratedTitle = func() bool { return false }
	if got := shell.title(); got != "bash ~/src" {
		t.Fatalf("title of a shell that sends none = %q", got)
	}
}

func TestSettingCanKeepTheProgramOutOfTheTitle(t *testing.T) {
	shell := newShellForTitle()
	show := false
	shell.session.runningCommandTitle = func() bool { return show }
	shell.session.acceptTitle(1, "aida@r100: ~")
	shell.process.runs(4242, "sleep")
	shell.wait(runningCommandTitleDelay)
	if got := shell.presentation(); got.DisplayTitle != "aida@r100: ~" || got.Program != "" {
		t.Fatalf("presentation with the setting off = %+v, want the shell's title alone and no program", got)
	}
	show = true
	if got := shell.title(); got != "sleep ~/src" {
		t.Fatalf("title once the setting is on again = %q", got)
	}
}

func TestProgramWithoutAKnownFolderIsNamedAlone(t *testing.T) {
	shell := newShellForTitle()
	shell.process.atPrompt("")
	if got := shell.title(); got != "bash" {
		t.Fatalf("title without a folder = %q", got)
	}
}

func TestFolderTheShellReportedIsUsedWhenTheProgramsIsUnknown(t *testing.T) {
	shell := newShellForTitle()
	shell.session.kind = KindSSH
	shell.process.atPrompt("")
	shell.session.acceptWorkingDirectory(1, "~/logs")
	if got := shell.title(); got != "bash ~/logs" {
		t.Fatalf("title with the folder the shell reported = %q", got)
	}
}

// remoteForegroundStub は、前面のプログラムと、接続先のホームを知っている SSH の Process である。
type remoteForegroundStub struct {
	*foregroundStub
	home string
}

func (p remoteForegroundStub) HomeDirectory() string { return p.home }

// 前面のプログラムのフォルダを読めなかったときは、シェルが OSC 7 で知らせたフォルダ（絶対パス）を使う。SSH でも、
// ローカルのシェルと同じく、ホームの下を ~ で始める。
func TestFolderTheShellReportedOverSSHIsShownUnderTheRemoteHome(t *testing.T) {
	shell := newShellForTitle()
	shell.process.atPrompt("")
	shell.session = newConnectionForTitle(remoteForegroundStub{foregroundStub: shell.process, home: "/home/dev"})
	shell.session.acceptWorkingDirectory(1, "/home/dev/logs")
	if got := shell.title(); got != "bash ~/logs" {
		t.Fatalf("title with the folder the shell reported over SSH = %q", got)
	}
}

func TestUnknownForegroundKeepsTheTitleAsItWas(t *testing.T) {
	shell := newShellForTitle()
	shell.process.known = false
	shell.session.acceptTitle(1, "aida@r100: ~")
	if got := shell.presentation(); got.DisplayTitle != "aida@r100: ~" || got.Program != "" {
		t.Fatalf("presentation when the foreground cannot be read = %+v", got)
	}
}

// tmuxStub は、シェルの代わりに tmux のセッションを開いた接続の Process である。
type tmuxStub struct{ *foregroundStub }

func (tmuxStub) OpenedTmuxSession() bool { return true }

// newConnectionForTitle は、接続名 r100 の SSH のセッションである。どの SSH のセッションも、［tmuxで開く］に
// 備えて tmux のセッションの名前を取ってある。
func newConnectionForTitle(process Process) *Session {
	session := &Session{
		id: "s1", kind: KindSSH, alias: "r100", title: "r100", fallbackTitle: "r100", titleSource: TitleConnection,
		generation: 1, state: StateConnected, buffer: NewRing(32), process: process, tmuxSession: "sshc-r100",
	}
	session.recomputeTitleLocked()
	return session
}

func TestTmuxConnectionKeepsItsTitle(t *testing.T) {
	shell := newShellForTitle()
	shell.session = newConnectionForTitle(tmuxStub{shell.process})
	shell.process.runs(4242, "tmux")
	shell.wait(runningCommandTitleDelay)
	if got := shell.title(); got != "r100" {
		t.Fatalf("title of a tmux connection = %q, want the connection name", got)
	}
}

// ［tmuxで開く］を選んでいない接続や、接続先に tmux が無くてシェルで開いた接続は、tmux の名前を取ってあっても、
// ほかのセッションと同じく前面のプログラムとフォルダから名前を作る。
func TestConnectionThatOpenedAShellIsNamedAfterItsProgram(t *testing.T) {
	shell := newShellForTitle()
	shell.session = newConnectionForTitle(shell.process)
	if got := shell.title(); got != "bash ~/src" {
		t.Fatalf("title of a connection with a shell = %q, want the program and its folder", got)
	}
	shell.process.runs(4242, "vim")
	shell.wait(runningCommandTitleDelay)
	if got := shell.title(); got != "vim ~/src" {
		t.Fatalf("title with vim in front = %q", got)
	}
}

// 接続先の前面は裏で読み直すので、名前が届いたときに手元にあるのは、それより前に読んだ状態である。
func TestTitleFromAnUnknownSenderIsShownUntilALaterReadingTellsWhoSentIt(t *testing.T) {
	shell := newShellForTitle()
	shell.session.kind = KindSSH
	before := time.Now().Add(-time.Second)
	shell.process.observedAt = before
	shell.process.runs(5000, "claude")
	shell.wait(runningCommandTitleDelay)
	shell.process.returnsToPrompt()
	shell.session.acceptTitle(1, "✳ API認証の修正")
	if got := shell.title(); got != "✳ API認証の修正" {
		t.Fatalf("title before the foreground is read again = %q, want it as it came", got)
	}
	shell.process.observedAt = time.Time{}
	shell.process.runs(5000, "claude")
	shell.wait(runningCommandTitleDelay)
	if got := shell.title(); got != "✳ API認証の修正" {
		t.Fatalf("title once Claude Code is read in front = %q, want its own title", got)
	}
}

func TestPromptTitleFromAnUnknownSenderCountsAsTheShells(t *testing.T) {
	shell := newShellForTitle()
	shell.session.kind = KindSSH
	shell.process.observedAt = time.Now().Add(-time.Second)
	shell.session.acceptTitle(1, "aida@pelican: ~/src")
	if got := shell.title(); got != "bash ~/src" {
		t.Fatalf("title after a prompt title = %q, want the shell's name without waiting", got)
	}
}

func TestNameTheShellWasToldToSendStaysWhileItsPromptTitleGivesWay(t *testing.T) {
	shell := newShellForTitle()
	shell.session.acceptTitle(1, "deploy checklist")
	if got := shell.presentation(); got.DisplayTitle != "deploy checklist" || got.Program != "bash" {
		t.Fatalf("presentation after printf set a name = %+v, want the name kept with the shell's icon", got)
	}
	shell.process.runs(4242, "sleep")
	shell.wait(runningCommandTitleDelay)
	if got := shell.title(); got != "deploy checklist" {
		t.Fatalf("title while sleep runs = %q, want the name the user gave kept", got)
	}
}

func TestPromptTitlesOfOtherShellsGiveWayToo(t *testing.T) {
	for _, title := range []string{"aida@r100:~/src", "~/src", "/var/log"} {
		shell := newShellForTitle()
		shell.session.acceptTitle(1, title)
		if got := shell.title(); got != "bash ~/src" {
			t.Errorf("title after the prompt title %q = %q", title, got)
		}
	}
}

// SSH の先で別のマシンへ ssh すると、その先のシェルがプロンプトのたびに名前を送る。送り主は ssh である。
func TestPromptTitlesFromAProgramInFrontKeepComingFromIt(t *testing.T) {
	shell := newShellForTitle()
	shell.session.kind = KindSSH
	shell.process.runs(5000, "ssh")
	shell.wait(runningCommandTitleDelay)
	shell.session.acceptTitle(1, "aida@dunlin: ~")
	if got := shell.title(); got != "aida@dunlin: ~" {
		t.Fatalf("title from the shell behind ssh = %q", got)
	}
	shell.process.observedAt = time.Now().Add(-time.Second)
	shell.session.acceptTitle(1, "aida@dunlin: ~/logs")
	if got := shell.title(); got != "aida@dunlin: ~/logs" {
		t.Fatalf("next prompt title behind ssh before the foreground is read again = %q, want it kept", got)
	}
}

// homeStub は、接続先のユーザーのホームフォルダを知っている SSH の Process である。前面のプログラムは答えない。
type homeStub struct {
	Process
	home string
}

func (p *homeStub) HomeDirectory() string { return p.home }

func sshSessionIn(directory, home string) *Session {
	session := &Session{
		id: "s1", kind: KindSSH, alias: "pelican", title: "pelican", fallbackTitle: "pelican",
		generation: 1, state: StateConnected, buffer: NewRing(32), process: &homeStub{home: home}, workingDirectory: directory,
	}
	session.recomputeTitleLocked()
	return session
}

func TestFolderOfANamedLocalShellIsShownUnderItsHomeAsTilde(t *testing.T) {
	home := localHomeDirectory()
	if home == "" {
		t.Skip("このマシンのホームフォルダが分からない")
	}
	shell := newShellForTitle()
	shell.session.workingDirectory = home + "/src"
	if err := shell.session.Rename("build"); err != nil {
		t.Fatal(err)
	}
	if got := shell.presentation(); got.TitleSource != TitleUser || got.Directory != "~/src" {
		t.Fatalf("presentation of a named shell in %s/src = %+v, want its folder written as the name writes it", home, got)
	}
}

func TestFolderOfAnSSHSessionIsShownUnderTheRemoteHomeAsTilde(t *testing.T) {
	if got := sshSessionIn("/home/dev/src", "/home/dev").View().Presentation.Directory; got != "~/src" {
		t.Fatalf("folder = %q, want it under the remote home as ~", got)
	}
}

// 開き直しの確認は、エンジンが止まったあとで出す。そのとき SSH の接続先には聞けないので、ホームフォルダも記録に
// 残す。開き直す場所は、縮めずに残す。
func TestReopeningOfAnSSHSessionKeepsItsFolderAndTheRemoteHome(t *testing.T) {
	reopening := sshSessionIn("/home/dev/src/api", "/home/dev").Reopening()
	if reopening.WorkingDirectory != "/home/dev/src/api" || reopening.HomeDirectory != "/home/dev" {
		t.Fatalf("reopening = %+v, want the folder as it is and the remote home", reopening)
	}
}

// 再接続を待つあいだ（Process が無い）と、つながり直したばかりで接続先の前面をまだ読んでいないあいだも、前に知った
// ホームを残す。エンジンがそのとき止まっても、開き直しの確認が ~ で出せるようにする。
func TestReopeningOfAnSSHSessionWaitingToReconnectKeepsTheHomeItKnew(t *testing.T) {
	session := sshSessionIn("/home/dev/src/api", "/home/dev")
	if home := session.Reopening().HomeDirectory; home != "/home/dev" {
		t.Fatalf("home while connected = %q", home)
	}
	session.mutex.Lock()
	session.showReconnectingLocked(ReconnectView{Attempt: 1, Limit: MaxReconnects})
	session.mutex.Unlock()
	if home := session.Reopening().HomeDirectory; home != "/home/dev" {
		t.Fatalf("home while waiting to reconnect = %q, want the one known before", home)
	}
}

// 画面は、シェルから自分で読んだフォルダ（コマンドのカードの作業フォルダ）も、同じホームで ~ から出す。
func TestPresentationCarriesTheHomeItsFolderIsShortenedWith(t *testing.T) {
	if got := sshSessionIn("/home/dev/src", "/home/dev").View().Presentation; got.HomeDirectory != "/home/dev" || got.Directory != "~/src" {
		t.Fatalf("presentation = %+v, want the remote home with the folder under it", got)
	}
}

func TestFolderOutsideTheHomeIsShownAsItIs(t *testing.T) {
	if got := sshSessionIn("/srv/www", "/home/dev").View().Presentation.Directory; got != "/srv/www" {
		t.Fatalf("folder = %q, want the path itself", got)
	}
	if got := sshSessionIn("/home/dev/src", "").View().Presentation.Directory; got != "/home/dev/src" {
		t.Fatalf("folder with the remote home unknown = %q, want the path itself", got)
	}
}
