package terminal

import (
	"context"
	"errors"
	"os"
	"time"
)

// ローカルのシェルは、sshc エンジンが起動し直しても残せる。PTY の親側を、エンジンが終わっても閉じない所
// （ShellKeeper）に預けておき、次のエンジンが受け取って（AdoptShell）、同じ ID のセッションとして続ける。預ける所を
// 持つのは、systemd のサービスで動くエンジンだけである（internal/shellhandover）。
//
// 止まるエンジンは、起動し直すときだけシェルを渡す（Registry.HandOver）。止まるだけのときは、ほかのセッションと同じく
// 終わらせる。強制終了したエンジンは渡せないので、次のエンジンは、預けてある PTY と、動いているあいだに書いてあった
// 記録（Registry.KeptShells）から続ける。それまでの出力は戻らない。

// HandoverProcess は、シェルを終わらせずに手放せる Process である。
type HandoverProcess interface {
	Process
	// BorrowTerminal は、PTY の親側の fd を、use のあいだだけ貸す。
	BorrowTerminal(use func(fd uintptr) error) error
	// StopReading は、待っている Read と、このあとの Read を、os.ErrDeadlineExceeded で返らせる。読んでいない出力は
	// PTY に残り、次のエンジンが読む。
	StopReading() error
}

// ShellKeeper は、シェルの PTY を、エンジンが終わっても閉じない所に預かる。Keep が失敗したシェルは、エンジンと一緒に
// 終わる。Forget は、セッションの mutex の中で呼ぶので、すぐに戻る。
type ShellKeeper interface {
	Keep(sessionID string, shell HandoverProcess) error
	Forget(sessionID string)
}

// KeptShell は、次のエンジンへ伝える、ローカルのシェルのセッションひとつ分である。JSON で書く。欄の意味を変えたら、
// internal/shellhandover の FormatVersion を上げる。
type KeptShell struct {
	ID            string
	ShellProfile  string
	Title         string
	FallbackTitle string
	TitleSource   TitleSource
	TitlePinned   bool
	Workspace     string
	Started       time.Time
	Size          Size

	WorkingDirectory    string
	NotificationVersion uint64
	LastNotification    *Notification
	Reports             KeptShellReports
	// ProgramStatus は、OSC 7501 の記録である。ProgramStatusUpdates は、報告に振った最後の番号である。
	ProgramStatus        map[string]ProgramStatus
	ProgramStatusUpdates uint64
	Resume               KeptResume

	// EndsLog は、次のエンジンがセッションのログを続けないことを表す。このエンジンが、ログに出さないシークレットの値を
	// 持っていた。値は渡さないので、続けるとログに出うる。
	EndsLog bool
	// Written は、ここまでに書いた出力の、増えるだけの位置（Ring.Written）である。
	Written uint64
	// Output は、出力の続きに要るものである。止まる処理を通らなかったエンジンのセッションでは nil。
	Output *KeptOutput
}

// KeptShellReports は、shellReports のうち、次のエンジンへ伝えるものである。
type KeptShellReports struct {
	Title               string
	TitleSender         KeptReportSender
	ProgramStatusSender KeptReportSender
	StartDirectory      string
	ProgramProgress     *ProgramProgress
	CommandStartedAt    time.Time
	VisibilityReports   bool
}

// KeptReportSender は、reportSender を伝える形である。
type KeptReportSender struct {
	Group      int
	ReceivedAt time.Time
}

// KeptResume は、起動し直すのを待っているプログラム（Session.resumeProgram）である。
type KeptResume struct {
	Program           string
	Directory         string
	Launch            ProgramLaunch
	StartsInDirectory bool
}

// KeptOutput は、流し直しのバッファと画面である。
type KeptOutput struct {
	// Start は、Data の最初のバイトの位置である。Screen は、その時点の画面を出すシーケンスである。バッファが出力を
	// まだ手放していなければ空で、Start は 0 である。
	Start  uint64
	Screen []byte
	Data   []byte
	// Sizes は、Data を書いたときのターミナルの大きさと、そのあとの変更である。
	Sizes []SizeAt
	// FollowedScreen は、問いを読むために追っている代替画面（screenPromptWatch）である。追っていなければ空。
	FollowedScreen        []byte
	ApplicationCursorKeys bool
}

// keepShell は、ローカルのシェルの PTY を預ける。預けたシェルは、終わったら引き取る。
func (r *Registry) keepShell(session *Session) {
	shell, ok := session.process.(HandoverProcess)
	if r.Keeper == nil || session.kind != KindShell || !ok || r.Keeper.Keep(session.id, shell) != nil {
		return
	}
	session.markKept(r.Keeper)
}

// markKept は、PTY が keeper に預けてあることを記録する。
func (s *Session) markKept(keeper ShellKeeper) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.exited != nil {
		// 預けているあいだに終わった。
		keeper.Forget(s.id)
		return
	}
	s.kept = true
	cleanup := s.cleanup
	s.cleanup = func() {
		keeper.Forget(s.id)
		if cleanup != nil {
			cleanup()
		}
	}
}

// KeptShells は、預けてあるシェルの今の様子を、一覧の順に返す。エンジンが強制終了したときに、次のエンジンが使う。
func (r *Registry) KeptShells() []KeptShell {
	var shells []KeptShell
	for _, session := range r.listedSessions() {
		if shell, ok := session.keptShell(); ok {
			shells = append(shells, shell)
		}
	}
	return shells
}

// KeptShellIDs は、エンジンが起動し直しても残るセッションの ID を、一覧の順に返す。
func (r *Registry) KeptShellIDs() []string {
	var ids []string
	for _, session := range r.listedSessions() {
		if session.staysAcrossRestart() {
			ids = append(ids, session.id)
		}
	}
	return ids
}

func (s *Session) staysAcrossRestart() bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.kept && s.exited == nil && !s.discarded
}

// HandOver は、預けてあるシェルを、終わらせずに手放し、次のエンジンへ伝えるものを一覧の順に返す。ctx が終わるまでに
// 手放せなかったシェルは返さない。返さなかったセッションは、BeginShutdown がほかと一緒に終わらせる。閉じて持っている
// セッション（undo_close.go）は、ユーザーには閉じたものなので渡さない。
func (r *Registry) HandOver(ctx context.Context) []KeptShell {
	var leaving []*Session
	for _, session := range r.listedSessions() {
		if session.beginHandover() {
			leaving = append(leaving, session)
		}
	}
	var shells []KeptShell
	for _, session := range leaving {
		if shell, ok := session.finishHandover(ctx); ok {
			shells = append(shells, shell)
		}
	}
	return shells
}

// beginHandover は、画面を外し、シェルの出力を読むのをやめさせる。渡せないセッションなら false を返す。
func (s *Session) beginHandover() bool {
	s.mutex.Lock()
	shell, ok := s.process.(HandoverProcess)
	if !ok || !s.kept || s.exited != nil || s.discarded {
		s.mutex.Unlock()
		return false
	}
	s.closeStreamsLocked()
	s.mutex.Unlock()
	return shell.StopReading() == nil
}

// finishHandover は、pump が止まるのを待ってから、シェルに知らせずに PTY を手放す。預けた先が PTY を持ち続けるので、
// 閉じてもシェルに SIGHUP は届かない。待つあいだにシェルが終わったら false を返す。
func (s *Session) finishHandover(ctx context.Context) (KeptShell, bool) {
	select {
	case <-s.Done():
	case <-ctx.Done():
		return KeptShell{}, false
	}
	s.inputMutex.Lock()
	defer s.inputMutex.Unlock()
	s.mutex.Lock()
	if s.exited != nil || s.discarded || s.process == nil {
		s.mutex.Unlock()
		return KeptShell{}, false
	}
	shell := s.describeLocked()
	shell.Output = s.keptOutputLocked()
	s.screenPrompt.stop()
	process := s.process
	// Hangup と ForceClose に、もうこのシェルへ届かせない。
	s.process = nil
	log, stopLogWatch := s.takeLogLocked()
	s.mutex.Unlock()
	_ = process.Close()
	note := logHandedOverNote
	if shell.EndsLog {
		note = logNotContinuedNote
	}
	closeLog(endedLog{log: log, stopWatch: stopLogWatch, note: note})
	s.reportEvent(SessionEvent{Kind: SessionHandedOver})
	return shell, true
}

// stoppedForHandover は、pump の Read が、シェルを渡すために止まったのか（StopReading）を返す。シェルが終わって
// 止まったのなら、渡す途中でもふつうに終わらせる。
func stoppedForHandover(readErr error) bool { return errors.Is(readErr, os.ErrDeadlineExceeded) }

func (s *Session) keptShell() (KeptShell, bool) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if !s.kept || s.exited != nil || s.discarded {
		return KeptShell{}, false
	}
	return s.describeLocked(), true
}

func (s *Session) describeLocked() KeptShell {
	records, updates := s.programStatus.copied()
	shell := KeptShell{
		ID: s.id, ShellProfile: s.shellProfile,
		Title: s.title, FallbackTitle: s.fallbackTitle, TitleSource: s.titleSource, TitlePinned: s.titlePinned,
		Workspace: s.workspace, Started: s.started, Size: s.size,
		WorkingDirectory: s.workingDirectory, NotificationVersion: s.notificationVersion,
		Reports:       s.shell.kept(),
		ProgramStatus: records, ProgramStatusUpdates: updates,
		Resume: KeptResume{
			Program: s.resumeProgram, Directory: s.resumeDirectory,
			Launch: s.resumeLaunch, StartsInDirectory: s.resumeStartsInDirectory,
		},
		EndsLog: s.logHidesSecrets,
		Written: s.buffer.Written(),
	}
	if s.lastNotification != nil {
		notification := *s.lastNotification
		shell.LastNotification = &notification
	}
	return shell
}

func (s *Session) keptOutputLocked() *KeptOutput {
	output := &KeptOutput{ApplicationCursorKeys: s.applicationCursorKeys}
	if s.screen.emulator != nil {
		screen, position := s.screen.snapshot()
		output.Screen, output.Start = []byte(screen), position
	}
	retained, _ := s.buffer.ReadAvailableFrom(output.Start, s.buffer.Capacity())
	output.Data = retained.Data
	output.Sizes = s.screen.sizesFrom(output.Start)
	if s.screenPrompt.emulator != nil {
		output.FollowedScreen = []byte(s.screenPrompt.emulator.Snapshot())
	}
	return output
}

func (r shellReports) kept() KeptShellReports {
	kept := KeptShellReports{
		Title: r.title, TitleSender: r.titleSender.kept(), ProgramStatusSender: r.programStatusSender.kept(),
		StartDirectory: r.startDirectory, CommandStartedAt: r.commandStartedAt, VisibilityReports: r.visibilityReports,
	}
	if r.programProgress != nil {
		progress := *r.programProgress
		kept.ProgramProgress = &progress
	}
	return kept
}

func (k KeptShellReports) reports() shellReports {
	return shellReports{
		title: k.Title, titleSender: k.TitleSender.sender(), programStatusSender: k.ProgramStatusSender.sender(),
		startDirectory: k.StartDirectory, programProgress: k.ProgramProgress,
		commandStartedAt: k.CommandStartedAt, visibilityReports: k.VisibilityReports,
	}
}

func (r reportSender) kept() KeptReportSender {
	return KeptReportSender{Group: r.group, ReceivedAt: r.receivedAt}
}

func (k KeptReportSender) sender() reportSender {
	return reportSender{group: k.Group, receivedAt: k.ReceivedAt}
}
