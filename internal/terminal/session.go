package terminal

import (
	"context"
	"sync"
	"time"
)

// readChunk は、PTY から一度に読むバイト数である。
const readChunk = 32 << 10

// Session は、開かれているターミナルひとつである。
type Session struct {
	id            string
	kind          Kind
	alias         string
	shellProfile  string
	title         string
	fallbackTitle string
	titleSource   TitleSource
	titlePinned   bool
	// started は、今のシェルが動き始めた時刻である。SSH がつながるまでは、セッションを開いた時刻が入る。mutex の中で
	// 読み書きする。
	started time.Time
	// workspace は、このセッションが入っているワークスペースの ID である。移せるので
	// mutex の中で読み書きする。
	workspace string

	mutex      sync.Mutex
	inputMutex sync.Mutex
	buffer     *Ring
	streams    map[*Stream]bool
	process    Process
	exited     *ExitInfo
	cleanup    func()
	// kept は、エンジンが止まっても残せるよう、シェルの PTY を預けてあるかである。shell_handover.go。
	kept    bool
	state   State
	problem string
	// applicationCursorKeys は、今のプログラムがカーソルキーのモード（DECCKM）を有効にしているか。
	applicationCursorKeys bool
	generation            uint64
	ready                 *processReadiness
	// screen は、バッファが手放した出力が残した画面である。求められたカーソルから流し直せないときに使う。
	// screen_checkpoint.go。
	screen screenCheckpoint
	// shell は、今のシェルが報告してきたことである。シェルが替わったら丸ごと捨てる。shell_reports.go。
	shell shellReports
	// runningCommandTitle は、ペインの名前に前面のプログラムを出してよいと設定が言っているかを返す。nil なら
	// 出してよい。preferGeneratedTitle は、シェルが送った名前より作った名前を先に出すかを返す。nil なら先に出す。
	// program_title.go。
	runningCommandTitle  func() bool
	preferGeneratedTitle func() bool
	// workingDirectory は、シェルが最後に報告したフォルダである。working_directory.go。
	workingDirectory    string
	notificationVersion uint64
	lastNotification    *Notification
	// programStatus は、OSC 7501 の記録を持つ。program_status_records.go。
	programStatus programStatusRecords
	// programBlocked は、セッションのプログラムがユーザーを待ち始めたとき・待ち終えたときに知らされる。聞き手が
	// いなければ nil。blockedReported は、最後に知らせた内容である。blocked_program.go。
	programBlocked  func(BlockedProgramChange)
	blockedReported bool
	// sessionChanged は、セッションに起きたことを知らされる。聞き手がいなければ nil。session_events.go。
	sessionChanged func(SessionEvent)
	// screenPrompt は、問いを報告できないプログラムの画面から、問いを読み取る。screen_prompt_watch.go。
	screenPrompt screenPromptWatch
	// visible は、つながっているブラウザのどれかがこのセッションを見せているかもしれないかである。replies は、
	// プログラムへ向かう途中の返事を持つ。visibility_reports.go。
	visible bool
	replies chan []byte
	// conversation は、会話が変わったことを知りたいストリームがあるあいだの、会話の見張りである。いなければ nil。
	// conversation_watch.go。
	conversation *conversationWatch

	connectedCallback func()
	connectedOnce     sync.Once

	// remoteHome は、SSH のセッションの接続先のホームフォルダのうち、最後に Process から知ったものである。
	// home_directory.go。
	remoteHome string

	// tmuxSession は、このセッションの接続が tmux で開くときに使う、tmux のセッションの名前である。SSH のセッション
	// にはどれも入り、接続が tmux を使うかは表さない（openedTmuxSession）。変わることは無い。tmux_session.go。
	tmuxSession string
	// resumeProgram は、このセッションが失ったシェルで走っていたプログラム（OSC 7501 の名前）である。ユーザーが
	// 新しいシェルで何かを実行するまで持つ。resume_program.go。
	resumeProgram   string
	resumeDirectory string
	// resumeLaunch は、resumeProgram を同じ会話で起動し直すのに要るものである。分からなければ空。
	resumeLaunch ProgramLaunch
	// resumeStartsInDirectory は、新しいシェルが、そのプログラムの走っていたフォルダで始まることを表す。
	resumeStartsInDirectory bool
	// restartProgramOnConnect は、開き直したセッションの最初のシェルに、resumeProgram を起動し直すコマンドを
	// 打ち込むことを表す。ユーザーが開き直すときに選ぶ。
	restartProgramOnConnect bool
	// launchLookup は、今のシェルの前面のプログラムを同じ会話で起動し直すのに要るものを探す。
	// program_launch_lookup.go。
	launchLookup programLaunchLookup

	reopen         func(ctx context.Context, size Size) (Process, error)
	reconnectError func(error) (retry bool, problem string)
	stopNotice     func(problem string) string
	reopenFailure  func(error) string
	startup        func() Startup
	// log は、ターミナルに出たものを残す（session_log.go）。ログを残さないセッションでは nil。
	log OutputLog
	// logConnectedBefore は、ログの中で、再接続と最初の接続を見分ける。
	logConnectedBefore bool
	// logPumpGeneration は、シェルの出力そのものを渡せない process について、ログが pump から出力を追っている
	// 世代である。0 は追っていない。
	logPumpGeneration uint64
	// logHidesSecrets は、ログに出さないシークレットの値を、ログが持っているかである。
	logHidesSecrets bool
	// stopLogWatch は、ログが見ている世代のシェルの出力（ShellOutput）を追うのをやめる。
	stopLogWatch func()
	size         Size
	// reconnection は、自動再接続の進み具合である。reconnection.go。
	reconnection reconnection
	// network は、このマシンの回線について OS が言うことである。nil なら OS は何も言わない。
	network      *NetworkWatch
	networkRetry time.Duration
	now          func() time.Time
	// stopping は、接続し直すのを待っている最中に閉じられたことを伝える。
	stopping chan struct{}
	// discarded は、ユーザーが自分でこのコンソールを閉じたことを表す。
	discarded bool
	delay     func(attempt int) time.Duration
	// reconnectLimit は、自動再接続を何回まで試みてよいかを、試みるたびに返す。
	// 設定の変更を次の試みから効かせるため、値ではなく関数で持つ。
	reconnectLimit func() int

	// done は pump が終わったことを示す。テストと停止処理だけが待つ。
	done chan struct{}
}

type processReadiness struct {
	done        chan struct{}
	err         error
	connectedAt time.Time
	// userInitiated は、この世代をユーザーの操作（開く、手動の再接続）が始めたことを
	// 表す。自動再接続の試みではないので、Ready の失敗を再接続の予算に数えない。
	userInitiated bool
}

// View は、一覧に出すためのセッションひとつ分である。
type View struct {
	ID        string
	Kind      Kind
	Alias     string
	Title     string
	Workspace string
	// Started は、今のシェルが動き始めた時刻である。SSH がつながるまでは、セッションを開いた時刻が入る。
	Started   time.Time
	Exited    *ExitInfo
	State     State
	Problem   string
	Reconnect *ReconnectView
	// Progress は、SSH の process が接続中か再接続中のあいだ入る。
	Progress *ConnectionProgress
	// HostKeyQuestion は、known_hosts に無いホスト鍵を信頼するかの答えを、接続が待っているあいだ入る。
	HostKeyQuestion *HostKeyQuestion
	// HostKeyChange は、ホスト鍵が変わったので接続せずに終わったセッションに入る。
	HostKeyChange *HostKeyChange
	// AwaitingPrompt は、接続が認証の問いへの答えを待っているかである。つながる前に Write が受け取る入力は
	// これだけである。
	AwaitingPrompt bool
	// PasswordSaveQuestion は、この接続に打ち込んだパスワードが、保存するかの答えを待っているあいだ真である。
	// パスワードそのものは View に入れない。
	PasswordSaveQuestion bool
	// Resume は、失ったシェルで走っていたプログラムを起動し直せるあいだ入る。
	Resume *ResumeHint
	// ProgramProgress は、今のプログラムの OSC 9;4 の報告である。SSH の接続の進み具合とは別である。
	ProgramProgress *ProgramProgress
	// ProgramStatus は、出す OSC 7501 の記録である。無ければ nil。
	ProgramStatus *ProgramStatus
	// MainProgramStatus は、通知と音が従う OSC 7501 の記録である。親の記録と、待っている子の記録から選ぶ。無ければ nil。
	MainProgramStatus *ProgramStatus
	// Forwards は、このセッションが開いている転送である。
	Forwards     []Forward
	Presentation Presentation
	// ShellProfile は、シェルのセッションが使うローカルのシェルプロファイルである。
	ShellProfile string
	// WorkingDirectory は、セッションが今いるフォルダである。分からなければ ""。
	WorkingDirectory string
	// NotificationVersion は、プログラムが通知を求めるたびに増える。LastNotification は、いちばん新しい通知である。
	NotificationVersion uint64
	LastNotification    *Notification
}

// CommandTarget は、確認の時点で生きているターミナル1つを、サーバーが決めた形で指す。再接続が新しい Process を
// 入れるたびに、公開しているセッションの ID が同じままでも Generation は変わる。
type CommandTarget struct {
	ID         string
	Kind       Kind
	Alias      string
	Title      string
	Generation uint64
}

func (s *Session) ID() string { return s.id }

// WhenConnected は、非同期の SSH の Process が実際に認証を終え、リモートのシェルを始めたあとに、1度だけ走らせる
// 処理を登録する。Ready のあとに登録してもよい。接続の成功を記録する前に、ストリームのチケットを発行しなければ
// ならないためである。
func (s *Session) WhenConnected(callback func()) {
	if callback == nil {
		return
	}
	s.mutex.Lock()
	s.connectedCallback = callback
	connected := s.state == StateConnected
	s.mutex.Unlock()
	if connected {
		s.signalConnected()
	}
}

func (s *Session) signalConnected() {
	s.mutex.Lock()
	callback := s.connectedCallback
	connected := s.state == StateConnected
	s.mutex.Unlock()
	if connected && callback != nil {
		s.connectedOnce.Do(callback)
	}
}

// Exit は終了理由を返す。実行中の場合は nil を返す。
func (s *Session) Exit() *ExitInfo {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.exited == nil {
		return nil
	}
	info := *s.exited
	return &info
}

// Done は現在のprocess世代のpumpが終了したとき閉じる。返したchannelは、手動再接続が
// 新しい世代を開始しても元の世代を指し続けるため、呼び出し側は待ち始めた終了だけを
// 決定的に観測できる。
func (s *Session) Done() <-chan struct{} {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.done
}

func (s *Session) Live() bool { return s.Exit() == nil }

// View は一覧に出すための写しである。
func (s *Session) View() View {
	directory := s.WorkingDirectory()
	home := s.homeDirectory()
	program, known := s.foregroundProgram()
	showsRunningCommand := s.showsRunningCommand()
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.shell.titleSender.resolve(program, known)
	s.endStatusOfReturnedProgramLocked(program, known)
	title := s.shownTitleLocked(program, known && showsRunningCommand, home)
	view := View{
		ID: s.id, Kind: s.kind, Alias: s.alias, Title: title.text, Workspace: s.workspace,
		Started: s.started, State: s.state, Problem: s.problem,
		ShellProfile: s.shellProfile, WorkingDirectory: directory,
		Presentation: Presentation{
			DisplayTitle: title.text, TitleSource: title.source, TitlePinned: s.titlePinned,
			Program: title.program, Directory: presentedDirectory(title, directory, home), HomeDirectory: home,
		},
		NotificationVersion: s.notificationVersion,
	}
	if s.lastNotification != nil {
		notification := *s.lastNotification
		view.LastNotification = &notification
	}
	if s.shell.programProgress != nil {
		progress := *s.shell.programProgress
		view.ProgramProgress = &progress
	}
	view.ProgramStatus = s.programStatus.summary()
	view.MainProgramStatus = s.programStatus.mainSummary()
	view.Resume = s.resumeHintLocked()
	if s.reconnection.view != nil {
		status := *s.reconnection.view
		view.Reconnect = &status
	}
	if s.exited != nil {
		info := *s.exited
		view.Exited = &info
	}
	if forwarder, ok := s.process.(Forwarder); ok {
		view.Forwards = forwarder.Forwards()
	}
	if progressing, ok := s.process.(Progressing); ok &&
		(s.state == StateConnecting || s.state == StateReconnecting) {
		progress := progressing.ConnectionProgress()
		if progress.Phase != "" {
			view.Progress = &progress
		}
	}
	if questioning, ok := s.process.(HostKeyQuestioning); ok &&
		(s.state == StateConnecting || s.state == StateReconnecting) {
		if question, asking := questioning.HostKeyQuestion(); asking {
			view.HostKeyQuestion = &question
		}
	}
	if refusing, ok := s.process.(HostKeyRefusing); ok && s.state == StateExited {
		if change, refused := refusing.HostKeyChange(); refused {
			view.HostKeyChange = &change
		}
	}
	if prompting, ok := s.process.(Prompting); ok &&
		(s.state == StateConnecting || s.state == StateReconnecting) {
		view.AwaitingPrompt = prompting.AwaitingPrompt()
	}
	if asking, ok := s.process.(PasswordSaveAsking); ok && s.state == StateConnected {
		_, view.PasswordSaveQuestion = asking.TypedPassword()
	}
	return view
}

// Write は打鍵を PTY へ渡す。
func (s *Session) Write(p []byte) (int, error) {
	s.inputMutex.Lock()
	defer s.inputMutex.Unlock()
	s.mutex.Lock()
	process, exited, state := s.process, s.exited, s.state
	s.mutex.Unlock()
	if exited != nil || process == nil {
		if exited == nil && (state == StateConnecting || state == StateReconnecting) {
			return len(p), nil
		}
		return 0, ErrExited
	}
	if state == StateConnecting || state == StateReconnecting {
		prompting, ok := process.(Prompting)
		if !ok || !prompting.AwaitingPrompt() {
			// Ready前の通常入力を溜めない。明示的な認証promptだけが例外である。
			return len(p), nil
		}
		return process.Write(p)
	}
	s.forgetProgramToResumeOnEnter(p)
	return process.Write(p)
}

// AnswerHostKey は、接続が待っているホスト鍵の問いに答える。問いが、まだこの fingerprint の鍵についてのもので
// あるときだけ答える。ユーザーが打ち込んで答えたあとや、接続が先へ進んだあとに押したボタンは、何にも答えない。
// 答えはその問いにだけ書き、あとの問いやシェルには書かない。
func (s *Session) AnswerHostKey(fingerprint string, accept bool) error {
	s.inputMutex.Lock()
	defer s.inputMutex.Unlock()
	s.mutex.Lock()
	process, state := s.process, s.state
	s.mutex.Unlock()
	questioning, ok := process.(HostKeyQuestioning)
	if !ok || (state != StateConnecting && state != StateReconnecting) {
		return ErrNoHostKeyQuestion
	}
	if !questioning.AnswerHostKey(fingerprint, accept) {
		return ErrNoHostKeyQuestion
	}
	return nil
}

// AnswerPasswordSave は、この接続に打ち込んだパスワードを保存するかに答える。answer が保存するか断るかを
// 行う。断られた答え（Vault がロックされている）は問いを残すので、ユーザーは答え直せる。
func (s *Session) AnswerPasswordSave(answer func(TypedPassword) error) error {
	s.mutex.Lock()
	asking, ok := s.process.(PasswordSaveAsking)
	s.mutex.Unlock()
	if !ok {
		return ErrNoPasswordSaveQuestion
	}
	typed, waiting := asking.TypedPassword()
	if !waiting {
		return ErrNoPasswordSaveQuestion
	}
	if err := answer(typed); err != nil {
		return err
	}
	asking.ForgetTypedPassword()
	return nil
}

// CommandTarget は、正確な入力のできる、接続済みの Process についてだけ、指す先を返す。一斉送信のプレビューは
// 接続先の名前ではなくこれを使うので、代わりのターミナルを黙って開くことが無い。
func (s *Session) CommandTarget() (CommandTarget, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.exited != nil || s.process == nil || s.state != StateConnected {
		return CommandTarget{}, ErrNotConnected
	}
	if _, ok := s.process.(ExactInput); !ok {
		return CommandTarget{}, ErrExactInputUnavailable
	}
	alias := s.alias
	if alias == "" && s.kind == KindShell {
		alias = "localhost"
	}
	return CommandTarget{ID: s.id, Kind: s.kind, Alias: alias, Title: s.title, Generation: s.generation}, nil
}

// WriteCommandInput は、プレビューが捉えた世代の Process にだけ書く。submit が false なら、復帰（CR）を
// 付けずにバイト列を入れる。
func (s *Session) WriteCommandInput(ctx context.Context, generation uint64, command string, submit bool) error {
	if len(command) == 0 || len(command) > MaxCommandBytes {
		return ErrCommandTooLarge
	}
	extra := 0
	if submit {
		extra = 1
	}
	payload := make([]byte, len(command)+extra)
	copy(payload, command)
	if submit {
		payload[len(command)] = '\r'
	}

	return s.writeToGeneration(ctx, generation, func(bool) ([]byte, error) { return payload, nil })
}

// WriteKeys は、プレビューが捉えた世代の Process にだけ、keys（KeyInput の名前）を順に押したものを書く。
func (s *Session) WriteKeys(ctx context.Context, generation uint64, keys []string) error {
	return s.writeToGeneration(ctx, generation, func(applicationCursorKeys bool) ([]byte, error) {
		input, err := KeyInput(keys, applicationCursorKeys)
		return []byte(input), err
	})
}

// writeToGeneration は、つながっている generation の Process にだけ、input が作るバイト列を書く。input には、
// 書く時点のカーソルキーのモードを渡す。
func (s *Session) writeToGeneration(
	ctx context.Context, generation uint64, input func(applicationCursorKeys bool) ([]byte, error),
) error {
	s.inputMutex.Lock()
	defer s.inputMutex.Unlock()
	s.mutex.Lock()
	if s.generation != generation {
		s.mutex.Unlock()
		return ErrGenerationChanged
	}
	process, exited, state, applicationCursorKeys := s.process, s.exited, s.state, s.applicationCursorKeys
	s.mutex.Unlock()
	if exited != nil || process == nil || state != StateConnected {
		return ErrNotConnected
	}
	writer, ok := process.(ExactInput)
	if !ok {
		return ErrExactInputUnavailable
	}
	payload, err := input(applicationCursorKeys)
	if err != nil {
		return err
	}
	s.forgetProgramToResumeOnEnter(payload)
	return writer.WriteExact(ctx, payload)
}

// Resize は PTY の大きさを変え、その大きさを覚える。再接続や置き換えで開く
// 新しい PTY はこの最新の大きさで始まる。再接続を待っている間（PTY がまだ
// 無い間）の変更も覚える。ブラウザは一度送った大きさを送り直さないので、
// ここで捨てると再接続後の PTY が古い大きさになり、リモートのプログラムが
// 見えない行へ描く。
func (s *Session) Resize(size Size) error {
	if !size.Valid() {
		return ErrInvalidSize
	}
	s.mutex.Lock()
	process, exited := s.process, s.exited
	log := s.log
	if exited == nil {
		s.size = size
		s.screen.resized(s.buffer.Written(), size)
		s.resizeFollowedScreenLocked(size)
	}
	s.mutex.Unlock()
	if log != nil && exited == nil {
		log.Resize(size)
	}
	if exited != nil {
		return ErrExited
	}
	if process == nil {
		// 再接続待ち。次の PTY は覚えた大きさで開く。
		return nil
	}
	return process.Resize(size)
}

// Discard は、このセッションがユーザーの意思で閉じられたことを記録する。
func (s *Session) Discard() {
	s.mutex.Lock()
	s.discarded = true
	s.mutex.Unlock()
}

// Discarded は、ユーザーが自分で閉じたかを返す。
func (s *Session) Discarded() bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.discarded
}

// Hangup は子プロセスへ SIGHUP を送る。終了そのものは pump が観測する。
func (s *Session) Hangup() error {
	s.stopReconnecting()
	s.mutex.Lock()
	process, exited := s.process, s.exited
	s.mutex.Unlock()
	if exited != nil || process == nil {
		return nil
	}
	return process.Hangup()
}

// stoppedLocked は、このセッションの process をもう公開しないと決まったかを返す。
// ユーザーが閉じたか（discarded）、再接続を止めたか engine が止まるか（stopping）で決まる。
// 呼び出し側が mutex を持つ。
func (s *Session) stoppedLocked() bool {
	if s.discarded {
		return true
	}
	select {
	case <-s.stopping:
		return true
	default:
		return false
	}
}

// forceClose は、自動再接続を止め、生きている Process を強制停止する。
func (s *Session) forceClose() error {
	s.stopReconnecting()
	s.mutex.Lock()
	process, exited := s.process, s.exited
	s.mutex.Unlock()
	if exited != nil || process == nil {
		return nil
	}
	return process.ForceClose()
}

// observeProcess は、今の Process が使えるようになるのを監視し始める。pending は、Ready が成功するまで
// 見せる状態である。Ready を持たない Process は、Open が同期で済むものとして扱う。
func (s *Session) observeProcess(pending State, successMessage string) {
	s.mutex.Lock()
	s.noteProgramToResumeLocked()
	s.launchLookup.forget()
	// 前のシェルはもう無い。それが報告したこと（名前、進み具合、走っているコマンド、可視の報告の求め）は
	// 新しいシェルのものではない。
	s.forgetShellReportsLocked()
	// 前のプロセスがしていたことも終わった。done や failed で残した結果は、ブラウザが見るまで残す。
	s.endActiveProgramStatusLocked()
	s.programStatus.drop(ProgramStatusIdle)
	s.screenPrompt.stop()
	s.applicationCursorKeys = false
	s.generation++
	generation := s.generation
	// 前のシェルは既に無い。ここから先の入力は新しいシェルへ届く。
	s.announceShellReplacedLocked()
	process := s.process
	readier, asynchronous := process.(Readier)
	if !asynchronous {
		s.ready = nil
		s.state = StateConnected
		s.problem = ""
		s.reconnection.view = nil
		s.mutex.Unlock()
		s.announceConnected(process, generation, successMessage)
		return
	}
	observed := &processReadiness{done: make(chan struct{}), userInitiated: pending == StateConnecting}
	s.ready = observed
	s.state = pending
	s.mutex.Unlock()

	go func() {
		<-readier.Ready()
		err := readier.ReadyErr()
		observed.err = err
		if err == nil {
			observed.connectedAt = s.now()
		}
		s.mutex.Lock()
		stopped := s.stoppedLocked() || s.exited != nil
		current := s.generation == generation && s.ready == observed && !stopped
		if current && err == nil {
			s.started = observed.connectedAt
			s.state = StateConnected
			s.problem = ""
			s.reconnection.view = nil
		}
		s.mutex.Unlock()
		connected := current && err == nil
		// pump は observed.done を待ってから、切れたことや終わったことを知らせる。その前に知らせる。
		if connected {
			s.reportEvent(SessionEvent{Kind: SessionConnected})
		}
		close(observed.done)
		if connected {
			s.announceConnected(process, generation, successMessage)
		}
	}()
}

// announceConnected は、Process が使える状態になったことをターミナルへ書き、起動時のものを送る。
//
// 動いていた tmux のセッションに戻ったなら、前のプログラムはそこで動いている。新しいシェルとは
// 言わず、続きからの案内も、打ち込む起動時のコマンドも要らない。
//
// 開き直したセッションでユーザーがプログラムの起動し直しを選んでいれば、案内の代わりに、起動時のものの最後に
// そのコマンドを打ち込む。打ち込んだコマンドはシェルが表示するので、同じことを案内の行とカードで言わない。
func (s *Session) announceConnected(process Process, generation uint64, successMessage string) {
	resumed := resumedTmuxSession(process)
	s.mutex.Lock()
	if resumed {
		s.forgetProgramToResumeLocked()
	}
	restart := s.takeProgramRestartLocked()
	s.mutex.Unlock()
	if successMessage != "" {
		if resumed {
			successMessage = reattachedTmuxMessage
		}
		s.publish([]byte(successMessage))
	}
	if restart == "" {
		s.announceProgramToResume()
	}
	s.signalConnected()
	s.startLog(process, generation)
	if !resumed {
		s.sendStartup(process, restart)
	}
}

// reattachedTmuxMessage は、再接続で動いていた tmux のセッションに戻ったときに書く行である。
const reattachedTmuxMessage = "\r\n[sshc] 再接続しました。\r\n"

// sendStartup は、Spec.Startup の知らせと手順を、使える状態になった Process へ送る。restart が空でなければ、
// 手順のあとにそれを打ち込む（プログラムの起動し直し）。起動時の手順がフォルダの移動や環境の用意をすることが
// あるので、それが済んでから起動する。
//
// 世代ごとに呼ぶので、再接続した新しいシェルにも同じものが届く。SSH の Process では
// Ready を待ってから送るので、手順は認証の問いへ答えとして流れず、知らせも
// 認証の問いに紛れない。待つ文字列のある手順を含むときは、待つあいだ呼び手を止めない
// よう、別の goroutine で送る（runStartupSteps）。
func (s *Session) sendStartup(process Process, restart string) {
	var startup Startup
	if s.startup != nil {
		startup = s.startup()
	}
	if restart != "" {
		startup.Steps = append(startup.Steps, StartupStep{Send: restart, Enter: true})
	}
	if announcer, ok := process.(Announcer); ok && startup.Notice != "" {
		announcer.Announce(startup.Notice)
	}
	s.hideInLog(startup.Secrets)
	s.mutex.Lock()
	generation := s.generation
	s.mutex.Unlock()
	if !startupStepsWait(startup.Steps) {
		for _, step := range startup.Steps {
			_, _ = process.Write(step.payload())
		}
		s.forgetRestartedProgram(generation, restart)
		return
	}
	go func() {
		// 手順が途中で止まったら、起動し直すコマンドは入力していないので、案内を残す。
		if s.runStartupSteps(process, generation, startup) {
			s.forgetRestartedProgram(generation, restart)
		}
	}()
}

// startPump は、セッションを動かし始める。回線の知らせは、呼び出し側へ戻る前に受け取り始める。
// セッションが呼び出し側の手に渡ったあとの回線の変化を、取りこぼさないためである。
func (s *Session) startPump(now func() time.Time) {
	_, networkChanged := s.network.State()
	go s.watchNetworkChanges(networkChanged, s.done)
	go s.pump(now)
}

// pump は PTY を読み、バッファへ書き、アタッチしているものへ配る。
func (s *Session) pump(now func() time.Time) {
	defer close(s.done)
	go s.writeReplies(s.done)
	s.mutex.Lock()
	connectedAt := s.started
	s.mutex.Unlock()
	for {
		s.mutex.Lock()
		process, ready, generation := s.process, s.ready, s.generation
		s.mutex.Unlock()
		// commandTimes は、読んでいるかたまりの中で見たコマンドの開始と終了である（command_times.go）。
		var commandTimes []commandTime
		var observer *oscObserver
		observer = newOSCObserver(oscReports{
			Title:         func(title string) { s.acceptTitle(generation, title) },
			Notify:        func(title, body string) { s.acceptNotification(generation, title, body, now()) },
			Progress:      func(progress *ProgramProgress) { s.acceptProgramProgress(generation, progress) },
			Directory:     func(directory string) { s.acceptWorkingDirectory(generation, directory) },
			PromptStarted: func() { s.acceptPromptStarted(generation) },
			CommandStarted: func() {
				at := now()
				s.acceptCommandStarted(generation, at)
				commandTimes = append(commandTimes, commandTime{kind: 'C', at: at, end: observer.observed})
			},
			CommandFinished: func(exitCode *int) {
				at := now()
				s.acceptCommandFinished(generation, exitCode, at)
				commandTimes = append(commandTimes, commandTime{kind: 'D', at: at, end: observer.observed})
			},
			ProgramStatus: func(report programStatusReport) { s.acceptProgramStatus(generation, report, now()) },
			Reset:         func() { s.acceptTerminalReset(generation) },
		})
		visibilityRequests := newVisibilityRequestObserver(func(request visibilityRequest) { s.acceptVisibilityRequest(generation, request) })
		alternateScreen := newAlternateScreenObserver(func() { s.startFollowingScreen(generation) })
		cursorKeysMode := newCursorKeysModeObserver(func(application bool) { s.acceptCursorKeysMode(generation, application) })
		buffer := make([]byte, readChunk)
		for {
			read, err := process.Read(buffer)
			if read > 0 {
				observer.Observe(buffer[:read])
				visibilityRequests.Observe(buffer[:read])
				alternateScreen.Observe(buffer[:read])
				cursorKeysMode.Observe(buffer[:read])
				s.followScreenOutput(generation, buffer[:read])
				s.publish(withCommandTimes(buffer[:read], commandTimes))
				commandTimes = commandTimes[:0]
				s.logPumpOutput(generation, buffer[:read])
			}
			if stoppedForHandover(err) {
				return
			}
			if err != nil {
				break
			}
		}
		// このプロセスはもう出力しない。次のシェルの出力より前に、モードを戻し、終わらなかったコマンドの印を閉じる。
		s.publish(endOfProcessOutput(now()))
		info := process.Wait()
		// 終わり方の文は、戻したあとの通常の画面へ書く。
		if info.Notice != "" {
			s.publish([]byte(info.Notice))
		}
		var connectionErr error
		if ready != nil {
			<-ready.done
			connectionErr = ready.err
		}
		s.endLogOfProcess(connectionErr == nil)
		if info.At.IsZero() {
			info.At = now()
		}
		_ = process.Close()
		settledAt := connectedAt
		if ready != nil && !ready.connectedAt.IsZero() {
			settledAt = ready.connectedAt
		}
		// ハンドシェイクに長く掛かった時間は安定稼働に数えない。Ready に失敗した
		// 再接続で予算を戻すと、失敗し続ける接続が永久に回り続ける。
		if connectionErr == nil && info.At.Sub(settledAt) >= ReconnectSettled {
			s.mutex.Lock()
			s.reconnection.attempts = 0
			s.mutex.Unlock()
		}

		if connectionErr != nil && ready.userInitiated {
			// 一度も接続できていない接続を「切断されました」として試し直さない。
			// 失敗の理由は接続ログとしてターミナルに出ている。
			s.recordConnectionFailure(connectionErr)
			s.announceEnterToReconnect(info)
			s.finish(info)
			return
		}
		if !s.reconnect(info, connectionErr, now) {
			s.announceEnterToReconnect(info)
			s.finish(info)
			return
		}
		connectedAt = now()
	}
}

// problemConnectFailed は、ユーザーが始めた接続が、固定の problem code を持たない
// 理由（名前解決、接続の拒否、タイムアウトなど）で失敗したことを表す。
const problemConnectFailed = "connect_failed"

// recordConnectionFailure は、ユーザーが始めた接続の失敗を problem に残す。
// 自動再接続はしていないので、再接続を止めたという文は書かない。
func (s *Session) recordConnectionFailure(err error) {
	problem := s.connectionFailureProblem(err)
	s.mutex.Lock()
	s.problem = problem
	s.mutex.Unlock()
}

// connectionFailureProblem は、ユーザーが始めた接続（最初の接続と手動の再接続）の
// 失敗を problem code にする。自動で試し直さないので、理由の分からない失敗は
// reconnect_failed ではなく connect_failed で表す。Ready の前に開けなかったときも、
// Ready で失敗したときも同じ code にする。
func (s *Session) connectionFailureProblem(err error) string {
	if _, code := s.classifyReconnectFailure(err); code != ProblemReconnectFailed {
		return code
	}
	return problemConnectFailed
}

// abandonProcess は、公開しないと決めた process を強制停止して閉じる。
// 終了の観測は呼び出し側が行う。
func abandonProcess(process Process) {
	_ = process.ForceClose()
	_ = process.Close()
}

// abandonAndWait は、pump が観測しない process を捨て、終わるまで待つ。
func abandonAndWait(process Process) {
	abandonProcess(process)
	process.Wait()
}

func (s *Session) finish(info ExitInfo) {
	s.mutex.Lock()
	if s.exited != nil {
		s.mutex.Unlock()
		return
	}
	log, stopLogWatch := s.takeLogLocked()
	s.finishLocked(info)
	ended := SessionEvent{Kind: SessionEnded, EndedBy: SessionEndedByItself, Problem: s.problem, ExitCode: info.Code, Signal: info.Signal}
	if s.discarded {
		ended.EndedBy = SessionEndedByUser
	}
	s.mutex.Unlock()
	closeLog(endedLog{log: log, stopWatch: stopLogWatch, note: logEndedNote})
	s.reportEvent(ended)
}

// finishLocked は、セッションの終わり方を記録し、持っていたものを手放す。呼び出し側が mutex を持つ。
func (s *Session) finishLocked(info ExitInfo) {
	s.exited = &info
	s.state = StateExited
	s.reconnection.view = nil
	s.screenPrompt.stop()
	s.reportBlockedProgramLocked()
	s.closeStreamsLocked()
	if s.cleanup != nil {
		cleanup := s.cleanup
		s.cleanup = nil
		cleanup()
	}
}
