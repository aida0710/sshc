package terminal

import (
	"context"
	"crypto/rand"
	"errors"
	"hash/fnv"
	"io"
	"slices"
	"sync"
	"time"

	"sshc/internal/randomid"
	"sshc/internal/validate"
)

// Spec は、開こうとしているセッションひとつ分の要求である。
type Spec struct {
	Kind  Kind
	Alias string
	// ShellProfile は、シェルのセッションが動かす、ローカルのシェルプロファイルの ID である。
	ShellProfile string
	// Title は一覧に出す名前である。ssh は alias、shell はシェルのプロファイルの名前。
	Title string
	// Workspace は、このセッションを入れるワークスペースの ID である。
	Workspace string
	Command   Command
	Size      Size
	// Open は呼び出し側が Process を生成するコールバックである。
	Open func(ctx context.Context, size Size) (Process, error)
	// Reopen の既定は Open である。輸送の再接続と手動の再接続に使う。
	Reopen func(ctx context.Context, size Size) (Process, error)
	// ReconnectError は再接続失敗を分類する。retry=false なら即座に停止する。
	// problem は公開用の固定コードであり、raw error を含めない。
	ReconnectError func(error) (retry bool, problem string)
	// ReconnectStopNotice は、ReconnectError が止めた再接続について、ターミナルへ
	// 書く1行を返す。nil か空なら、設定を直すよう促す既定の文を書く。
	ReconnectStopNotice func(problem string) string
	// ReopenFailureText は、開き直しが Process を返せなかった理由をターミナルに書く文にする。
	// nil なら失敗の文をそのまま書く。
	ReopenFailureText func(error) string
	// Startup は、Process が使える状態になるたびに（再接続を含む）、その Process へ
	// 送るものを返す。nil なら何も送らない。
	Startup func() Startup
	Cleanup func()
	// TmuxSession は、前のエンジンでこのセッションが取っていた tmux のセッションの名前である。
	// 新しいセッションは空で、Registry が決める。
	TmuxSession string
	// ResumeProgram は、前のエンジンでこのセッションに動いていた、続きから始められるプログラムの
	// OSC 7501 の名前である。無ければ空。
	ResumeProgram string
	// ResumeLaunch は、ResumeProgram を同じ会話で起動し直すのに要るものである。分からなければ空。
	ResumeLaunch ProgramLaunch
	// ResumeStartsInDirectory は、そのプログラムが動いていたフォルダで新しいシェルが始まることを表す。
	ResumeStartsInDirectory bool
	// RestartProgram は、最初のシェルに ResumeProgram を起動し直すコマンドを打ち込むことを表す。案内のカードを
	// 出す代わりである。
	RestartProgram bool
}

// Startup は、使える状態になった Process へ、接続のたびに送るものである。
type Startup struct {
	// Notice は、手順より先にターミナルへ書く 1 行である。空なら書かない。
	// Process が Announcer でなければ（ローカルのシェルなど）書かない。
	Notice string
	// Steps は、Notice のあとで順に打ち込むものである（startup_steps.go）。
	Steps []StartupStep
	// Wait は、待つ文字列のある手順が、それが出るまで待つ長さである。
	Wait time.Duration
	// Secrets は、Steps に入っているシークレットの値である。シェルが打ち返すことがあるので、
	// セッションのログには書かない。
	Secrets []string
}

// Registry は、開いているセッションと、終了して残しているセッションを持つ。
type Registry struct {
	// Start は PTY を確保する。nil の場合はセッションを開始できない。
	Start  Starter
	Limits func() Limits
	// ReconnectDelay は、輸送が落ちたあと接続し直すまでの間隔である。nil なら既定。
	ReconnectDelay func(attempt int) time.Duration
	// ReconnectLimit は、自動再接続を何回まで試みてよいかを返す。nil なら既定。
	ReconnectLimit func() int
	// RunningCommandTitle は、前面のプログラムの名前をペイン名に出すかを返す。PreferGeneratedTitle は、シェルが
	// 送った名前より「プログラム ~/フォルダ」を先に出すかを返す（program_title.go）。どちらも nil なら出す。
	RunningCommandTitle  func() bool
	PreferGeneratedTitle func() bool
	// ProgramBlocked は、セッションのプログラムがユーザーを待ち始めたとき・待ち終えたときに知らされる
	// （blocked_program.go）。聞き手がいなければ nil。セッションの mutex の中で走るので、すぐに戻り、セッションを
	// 呼んではならない。
	ProgramBlocked func(BlockedProgramChange)
	// SessionChanged は、セッションを開いた、つながった、切れた、終わったことを知らされる（session_events.go）。
	// 聞き手がいなければ nil。どの mutex も持たずに呼ぶ。
	SessionChanged func(SessionEvent)
	// OpenLog は、セッションを開くときにそのログを開く。設定がそのセッションのログを残さないなら nil を返す
	// （internal/sessionlog）。セッションごとに尋ねるので、設定の変更は次のセッションから効く。
	OpenLog func(LogTarget) (OutputLog, error)
	// Keeper は、エンジンが止まってもローカルのシェルが残るよう、PTY を預かる（shell_handover.go）。nil なら残さない。
	Keeper ShellKeeper
	// Network は、このマシンの回線について OS が言うことである。nil なら OS は何も言わない。
	Network *NetworkWatch
	// NetworkRetryInterval は、回線が戻ったかを確かめる間隔である。0 なら既定。
	NetworkRetryInterval time.Duration
	// UndoCloseTime は、ユーザーが閉じたセッションを、取り消せるように止めずに持っておく長さを返す
	// （undo_close.go）。0 なら持たずにすぐ止める。nil なら既定の長さ。
	UndoCloseTime func() time.Duration
	// Now と Random は、テストが時計と ID を固定するためにここにある。AfterFunc も、テストが期限を
	// 好きなときに来させるためにある。nil なら time.AfterFunc。
	Now       func() time.Time
	Random    io.Reader
	AfterFunc func(wait time.Duration, fire func()) (stop func() bool)

	mutex    sync.Mutex
	waiters  *sync.Cond
	sessions []*Session
	// held は、sessions のうち、ユーザーが閉じたが取り消せるあいだ持っているものである。一覧の同じ位置に
	// 残すので、取り消すと同じワークスペースの同じ順に戻る。一覧に出す操作と、ID で引く操作からは隠す。
	held map[*Session]*heldClose
	// waitingPrograms は、ユーザーを待っているプログラムである。自分の mutex を持つ。
	waitingPrograms waitingPrograms

	closing bool
	forced  bool

	pending           map[uint64]context.CancelFunc
	pendingReconnects int
	// pendingTmuxSessions は、確保中のセッションが取った tmux のセッションの名前である。
	pendingTmuxSessions map[uint64]string
	nextTicket          uint64
	// outstanding は、送り出したまま戻っていない graceful/force の呼び出し数。
	outstanding int
	joined      []error

	waiting bool
	waited  bool
	waitErr error
}

// condition は mutex に対応する条件変数を返す。
func (r *Registry) condition() *sync.Cond {
	if r.waiters == nil {
		r.waiters = sync.NewCond(&r.mutex)
	}
	return r.waiters
}

// reconnectDelay は、接続し直すまで待つ間隔である。
func (r *Registry) reconnectDelay(attempt int, sessionID string) time.Duration {
	if r.ReconnectDelay != nil {
		return r.ReconnectDelay(attempt)
	}
	return jitteredReconnectDelay(attempt, sessionID)
}

// jitteredReconnectDelay は、同時に切れたセッションの再接続を分散する。
// ランダムな session ID で集中を避けつつ、同じセッションの表示時刻は純粋計算で
// 安定させる。
func jitteredReconnectDelay(attempt int, sessionID string) time.Duration {
	hash := fnv.New32a()
	_, _ = hash.Write([]byte(sessionID))
	_, _ = hash.Write([]byte{byte(attempt), byte(attempt >> 8)})
	span := uint32(ReconnectJitterMaxPercent - ReconnectJitterMinPercent + 1)
	percent := ReconnectJitterMinPercent + int(hash.Sum32()%span)
	return ReconnectBase(attempt) * time.Duration(percent) / 100
}

// reconnectLimit は、自動再接続を何回まで試みるかである。
func (r *Registry) reconnectLimit() int {
	if r.ReconnectLimit == nil {
		return MaxReconnects
	}
	return NormaliseReconnects(r.ReconnectLimit())
}

func (r *Registry) now() time.Time {
	if r.Now == nil {
		return time.Now()
	}
	return r.Now()
}

func (r *Registry) limits() Limits {
	if r.Limits == nil {
		return DefaultLimits()
	}
	return r.Limits().Normalise()
}

func (r *Registry) random() io.Reader {
	if r.Random == nil {
		return rand.Reader
	}
	return r.Random
}

// liveCount は、確保中または生存中のセッション数を重複なく返す。
// 手動再接続は既存セッションを生存状態へ戻してから pending にも載るため、
// pendingReconnects の分だけ二重計上を除く。閉じて持っているセッションは数えない。ユーザーには閉じた
// ものなので、上限で閉じて空けた枠に新しいセッションを開けるようにする。戻すときに上限を確かめる。
func (r *Registry) liveCount() int {
	live := len(r.pending) - r.pendingReconnects
	for _, session := range r.sessions {
		if r.held[session] == nil && session.Live() {
			live++
		}
	}
	return live
}

// sessionStart は、セッションを動かし始めるのに要る、開き方（Spec）のほかのものである。
type sessionStart struct {
	id      string
	process Process
	size    Size
	// scrollback は、流し直しのバッファの大きさである。
	scrollback  int
	tmuxSession string
}

// newSession は、動いている process のセッションを組み立てる。一覧に足すのと、動かし始めるのは呼び出し側が行う。
func (r *Registry) newSession(spec Spec, start sessionStart) *Session {
	session := &Session{
		id: start.id, kind: spec.Kind, alias: spec.Alias, shellProfile: spec.ShellProfile, title: spec.Title,
		fallbackTitle: spec.Title,
		workspace:     spec.Workspace,
		started:       r.now(),
		buffer:        NewRing(start.scrollback),
		screen:        newScreenCheckpoint(start.size),
		streams:       map[*Stream]bool{},
		process:       start.process,
		cleanup:       spec.Cleanup,
		done:          make(chan struct{}),
		replies:       make(chan []byte, maxQueuedReplies),
		// 接続し直せるのは、開き方を知っているセッションだけである。
		reopen:         spec.Reopen,
		reconnectError: spec.ReconnectError,
		stopNotice:     spec.ReconnectStopNotice,
		reopenFailure:  spec.ReopenFailureText,
		startup:        spec.Startup,
		size:           start.size,
		stopping:       make(chan struct{}),
		state:          StateConnecting,
		delay: func(attempt int) time.Duration {
			return r.reconnectDelay(attempt, start.id)
		},
		reconnectLimit:       r.reconnectLimit,
		runningCommandTitle:  r.RunningCommandTitle,
		preferGeneratedTitle: r.PreferGeneratedTitle,
		now:                  r.now,
		programBlocked:       r.noteBlockedProgram,
		sessionChanged:       r.noteSessionEvent,
		network:              r.Network,
		networkRetry:         r.NetworkRetryInterval,
		tmuxSession:          start.tmuxSession,
	}
	if session.networkRetry == 0 {
		session.networkRetry = networkRetryInterval
	}
	return session
}

// Open は PTY をひとつ確保し、その中でプログラムを起動する。
func (r *Registry) Open(ctx context.Context, spec Spec) (*Session, error) {
	limits := r.limits()

	r.mutex.Lock()
	if r.closing {
		r.mutex.Unlock()
		return nil, ErrShuttingDown
	}
	if r.Start == nil && spec.Open == nil {
		r.mutex.Unlock()
		return nil, ErrNoStarter
	}
	if r.liveCount() >= limits.MaxSessions {
		r.mutex.Unlock()
		return nil, ErrSessionLimit
	}
	id, err := r.mintID()
	if err != nil {
		r.mutex.Unlock()
		return nil, err
	}
	tmuxSession := r.claimTmuxSessionLocked(spec)
	creation, cancel := context.WithCancel(WithTmuxSession(ctx, tmuxSession))
	ticket := r.reserve(cancel)
	r.holdTmuxSessionLocked(ticket, tmuxSession)
	r.mutex.Unlock()

	size := spec.Size
	if !size.Valid() {
		size = DefaultSize()
	}
	open := spec.Open
	if open == nil {
		command := spec.Command
		if spec.Kind == KindShell {
			command = command.withSessionID(id)
		}
		open = func(ctx context.Context, size Size) (Process, error) {
			return r.Start.Start(ctx, command, size)
		}
	}
	process, err := open(creation, size)
	if err != nil {
		r.mutex.Lock()
		r.unreserve(ticket)
		r.mutex.Unlock()
		cancel()
		if spec.Cleanup != nil {
			spec.Cleanup()
		}
		return nil, err
	}

	session := r.newSession(spec, sessionStart{id: id, process: process, size: size, scrollback: limits.Scrollback, tmuxSession: tmuxSession})
	if ValidProgramLaunch(spec.ResumeProgram, spec.ResumeLaunch) {
		session.resumeProgram = spec.ResumeProgram
		session.resumeLaunch = spec.ResumeLaunch
		session.resumeStartsInDirectory = spec.ResumeStartsInDirectory
		session.restartProgramOnConnect = spec.RestartProgram
	}
	if spec.Alias != "" {
		session.titleSource = TitleConnection
	} else {
		session.titleSource = TitleFallback
	}
	if spec.Reopen == nil {
		session.reopen = spec.Open
	}
	// 予約の解除と一覧への追加を同じロックの中で行う。間が空くと、そこで始まった停止は
	// 予約も一覧も空と見る。Wait は先に戻り、BeginShutdown の Hangup も届かない。
	r.mutex.Lock()
	r.unreserve(ticket)
	lost := r.closing || creation.Err() != nil
	if !lost {
		r.sessions = append(r.sessions, session)
	}
	r.mutex.Unlock()
	cancel()
	if lost {
		// 停止開始後に返った Process は公開せず、ここで終了する。
		r.discard(process, spec.Cleanup)
		return nil, ErrShuttingDown
	}
	r.prune()
	session.reportEvent(SessionEvent{Kind: SessionOpened})
	r.keepShell(session)
	session.openLog(r.OpenLog, session.started)
	session.observeProcess(StateConnecting, "")
	session.startPump(r.now)
	return session, nil
}

// reserve は確保処理へ識別子を割り当てる。呼び出し側が mutex を保持する。
func (r *Registry) reserve(cancel context.CancelFunc) uint64 {
	if r.pending == nil {
		r.pending = map[uint64]context.CancelFunc{}
	}
	r.nextTicket++
	ticket := r.nextTicket
	r.pending[ticket] = cancel
	return ticket
}

// unreserve は reserve した識別子を外し、予約が空くのを待つ停止処理へ知らせる。
// 呼び出し側が mutex を保持する。
func (r *Registry) unreserve(ticket uint64) {
	delete(r.pending, ticket)
	delete(r.pendingTmuxSessions, ticket)
	r.condition().Broadcast()
}

// holdTmuxSessionLocked は、確保が終わるまで name を取っておく。呼び出し側が mutex を保持する。
func (r *Registry) holdTmuxSessionLocked(ticket uint64, name string) {
	if name == "" {
		return
	}
	if r.pendingTmuxSessions == nil {
		r.pendingTmuxSessions = map[uint64]string{}
	}
	r.pendingTmuxSessions[ticket] = name
}

// discard は、公開しないと決めた Process を強制停止して回収する。
func (r *Registry) discard(process Process, cleanup func()) {
	abandonAndWait(process)
	if cleanup != nil {
		cleanup()
	}
}

// dispatch は、外部の呼び出しひとつを送り出し、戻るまでを数える。
func (r *Registry) dispatch(call func() error) {
	r.mutex.Lock()
	r.outstanding++
	r.mutex.Unlock()
	go func() {
		err := call()
		r.mutex.Lock()
		if err != nil {
			r.joined = append(r.joined, err)
		}
		r.outstanding--
		r.condition().Broadcast()
		r.mutex.Unlock()
	}()
}

// mintID は、この一覧の中で衝突しない識別子を作る。
func (r *Registry) mintID() (string, error) {
	taken := make(map[string]bool, len(r.sessions))
	for _, session := range r.sessions {
		taken[session.id] = true
	}
	return randomid.UnusedID(r.random(), func(id string) (bool, error) { return taken[id], nil })
}

// listedSessions は、一覧に出すセッションを一覧の順に写す。閉じて持っているものは含めない。セッションに
// 聞くこと（View、Exit など）は、写したあとで一覧のロックの外で聞く。重い出力を読むセッションは、そのあいだ
// 自分のロックを持つ。一覧のロックの中で待つと、ほかのセッションを引く操作（Lookup）まで止まる。
func (r *Registry) listedSessions() []*Session {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	return slices.DeleteFunc(slices.Clone(r.sessions), func(session *Session) bool { return r.held[session] != nil })
}

// prune は、ユーザーが捨てた終了済みセッションを一覧から除き、残す終了済みセッションを終わった時刻の
// 新しい方から RetainedExited 本までにする。
func (r *Registry) prune() {
	dropped := endedSessionsToDrop(r.listedSessions())
	if len(dropped) == 0 {
		return
	}
	r.mutex.Lock()
	defer r.mutex.Unlock()
	// 読んだあとで手動の再接続が始まったセッションは残す。確かめるのは終わったセッションだけで、それは出力を
	// 読まないので、自分のロックを長くは持たない。
	r.sessions = slices.DeleteFunc(r.sessions, func(session *Session) bool {
		return dropped[session] && !session.Live()
	})
}

// endedSessionsToDrop は、一覧の順に並べた sessions のうち、一覧から除く終了済みセッションを返す。一覧の順は
// ユーザーが並べ替えるので、位置では新しさが分からない。終わった時刻が同じなら、一覧の後ろにある方を新しいと
// みなす。
func endedSessionsToDrop(sessions []*Session) map[*Session]bool {
	type endedSession struct {
		session *Session
		at      time.Time
	}
	dropped := make(map[*Session]bool)
	var ended []endedSession
	for index := len(sessions) - 1; index >= 0; index-- {
		session := sessions[index]
		// 自動の再接続は一覧のロックの外で終了を取り消すので、終わった時刻はここで一度だけ読む。
		exit := session.Exit()
		switch {
		case exit == nil:
		case session.Discarded():
			dropped[session] = true
		default:
			ended = append(ended, endedSession{session: session, at: exit.At})
		}
	}
	if len(ended) > RetainedExited {
		slices.SortStableFunc(ended, func(left, right endedSession) int { return right.at.Compare(left.at) })
		for _, old := range ended[RetainedExited:] {
			dropped[old.session] = true
		}
	}
	return dropped
}

func (r *Registry) MaxSessions() int { return r.limits().MaxSessions }

// Sessions は、生存と終了済みの両方を、一覧の順に返す。一覧は開いた順に足され、ユーザーが
// MoveToWorkspace で並べ替える。
func (r *Registry) Sessions() []View {
	r.prune()
	sessions := r.listedSessions()
	views := make([]View, 0, len(sessions))
	for _, session := range sessions {
		views = append(views, session.View())
	}
	return views
}

// Lookup は識別子でセッションを引く。
func (r *Registry) Lookup(id string) (*Session, bool) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	index := r.indexOf(id)
	if index < 0 {
		return nil, false
	}
	return r.sessions[index], true
}

// CommandTarget は、今ある生きたセッションだけを指す。ID を SSH の別名として扱うことは無いので、代わりに
// 新しい接続を作ることも無い。
func (r *Registry) CommandTarget(id string) (CommandTarget, error) {
	session, ok := r.Lookup(id)
	if !ok {
		return CommandTarget{}, ErrNotFound
	}
	return session.CommandTarget()
}

// WriteCommandInput は、指定の世代にだけ書き、求められれば Enter を続ける。
func (r *Registry) WriteCommandInput(ctx context.Context, target CommandTarget, command string, submit bool) error {
	session, ok := r.Lookup(target.ID)
	if !ok {
		return ErrNotFound
	}
	return session.WriteCommandInput(ctx, target.Generation, command, submit)
}

// WriteKeys は、指定の世代にだけ、keys を順に押したものを書く。
func (r *Registry) WriteKeys(ctx context.Context, target CommandTarget, keys []string) error {
	session, ok := r.Lookup(target.ID)
	if !ok {
		return ErrNotFound
	}
	return session.WriteKeys(ctx, target.Generation, keys)
}

// HideInLog は、セッション id のログにシークレットの値を出さないようにする（Session.HideInLog）。無くなった
// セッションはログを残さない。
func (r *Registry) HideInLog(id string, secrets []string) {
	if session, ok := r.Lookup(id); ok {
		session.HideInLog(secrets)
	}
}

// StartForward は、今あるつながった SSH のセッションに、一時的な転送を1つ足す。
func (r *Registry) StartForward(ctx context.Context, id string, request ForwardRequest) (Forward, error) {
	session, ok := r.Lookup(id)
	if !ok {
		return Forward{}, ErrNotFound
	}
	return session.StartForward(ctx, request)
}

// RetryForward は、開けなかった保存済みの転送を、今の接続で開き直す。
func (r *Registry) RetryForward(id, forwardID string) (Forward, error) {
	session, ok := r.Lookup(id)
	if !ok {
		return Forward{}, ErrNotFound
	}
	return session.RetryForward(forwardID)
}

// StopForward は、ターミナルのセッションを終わらせずに、転送を1つ閉じる。
func (r *Registry) StopForward(id, forwardID string) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	return session.StopForward(forwardID)
}

// StopReconnecting は自動再接続の待機を打ち切り、セッションを終了状態のまま残す。
// pump が終了状態を確定するまで待つので、戻った時点の一覧は既に exited を示す。
func (r *Registry) StopReconnecting(ctx context.Context, id string) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	done := session.Done()
	if err := session.StopReconnecting(); err != nil {
		return err
	}
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// AnswerPasswordSave は、セッションが尋ねている、打ったパスワードを保存するかの問いに答える。
func (r *Registry) AnswerPasswordSave(id string, answer func(TypedPassword) error) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	return session.AnswerPasswordSave(answer)
}

// AnswerHostKey は、接続中のセッションが待っている、known_hosts に無いホスト鍵の問いに答える。
// 問いがその鍵についてのものでなくなっていれば ErrNoHostKeyQuestion を返す。
func (r *Registry) AnswerHostKey(id, fingerprint string, accept bool) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	return session.AnswerHostKey(fingerprint, accept)
}

// Reconnect は終了済みのSSHセッションを同じIDとscrollbackのまま開き直す。
// 新規Openと同じ上限に数え、closeやengine停止が先行したProcessは公開しない。
func (r *Registry) Reconnect(ctx context.Context, id string) (*Session, error) {
	limits := r.limits()
	r.mutex.Lock()
	if r.closing {
		r.mutex.Unlock()
		return nil, ErrShuttingDown
	}
	index := r.indexOf(id)
	if index < 0 {
		r.mutex.Unlock()
		return nil, ErrNotFound
	}
	session := r.sessions[index]
	if r.liveCount() >= limits.MaxSessions {
		r.mutex.Unlock()
		return nil, ErrSessionLimit
	}
	reopen, size, previous, err := session.prepareManualReconnect()
	if err != nil {
		r.mutex.Unlock()
		return nil, err
	}
	creation, cancel := context.WithCancel(WithTmuxSession(ctx, session.tmuxSession))
	ticket := r.reserve(cancel)
	r.pendingReconnects++
	r.mutex.Unlock()

	process, openErr := reopen(creation, size)

	r.mutex.Lock()
	r.pendingReconnects--
	r.unreserve(ticket)
	lost := r.closing || creation.Err() != nil
	r.mutex.Unlock()
	cancel()

	if openErr != nil {
		session.failManualReconnect(previous, session.connectionFailureProblem(openErr))
		return nil, openErr
	}
	if lost || !session.completeManualReconnect(process, r.now()) {
		r.discard(process, nil)
		session.failManualReconnect(previous, "")
		if lost {
			return nil, ErrShuttingDown
		}
		return nil, ErrReconnectUnavailable
	}
	session.startPump(r.now)
	return session, nil
}

// Rename は、ユーザーが入力した名前を、セッションの表示名にする。双方向制御文字のある名前は断る。
// Session.Rename は、保存した名前でセッションを開き直すときにも使うので、そちらでは断らない。断ると、前に付けた
// 名前が、開き直したときに消える。
func (r *Registry) Rename(id, title string) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	if validate.HasBidirectionalControl(title) {
		return ErrInvalidTitle
	}
	return session.Rename(title)
}

// UnpinTitle は、表示する名前を、ターミナル自身の名前か、接続名による代わりの名前に、また任せる。
func (r *Registry) UnpinTitle(id string) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	session.UnpinTitle()
	return nil
}

// Close は、ユーザーが閉じると決めたセッションを強制停止し、一覧から消す。取り消せない。
func (r *Registry) Close(id string) error {
	session, ok := r.Lookup(id)
	if !ok {
		return ErrNotFound
	}
	return r.stop(session)
}

// stop は、session を強制停止し、一覧から消す。閉じて持っていたものなら、その記録も消す。止められなければ
// 一覧に残して、そのことを返す。
func (r *Registry) stop(session *Session) error {
	session.Discard()
	session.closeStreams()
	if session.Live() {
		if err := session.forceClose(); err != nil {
			return err
		}
	}
	r.mutex.Lock()
	defer r.mutex.Unlock()
	r.sessions = slices.DeleteFunc(r.sessions, func(listed *Session) bool { return listed == session })
	delete(r.held, session)
	return nil
}

// BeginShutdown は、停止を頼むだけである。何も待たない。
func (r *Registry) BeginShutdown() {
	r.mutex.Lock()
	if r.closing {
		r.mutex.Unlock()
		return
	}
	r.closing = true
	// 閉じて持っているセッションも、ほかと一緒にここで止める。期限を待たない。
	r.stopHeldTimersLocked()
	sessions := append([]*Session(nil), r.sessions...)
	cancels := make([]context.CancelFunc, 0, len(r.pending))
	for _, cancel := range r.pending {
		cancels = append(cancels, cancel)
	}
	r.mutex.Unlock()

	for _, cancel := range cancels {
		cancel()
	}
	for _, session := range sessions {
		session.closeStreams()
	}
	for _, session := range sessions {
		r.dispatch(session.Hangup)
	}
}

// ForceClose は、締切に達した合図である。これも何も待たない。
func (r *Registry) ForceClose() {
	r.mutex.Lock()
	if r.forced {
		r.mutex.Unlock()
		return
	}
	r.forced = true
	r.closing = true
	r.stopHeldTimersLocked()
	sessions := append([]*Session(nil), r.sessions...)
	cancels := make([]context.CancelFunc, 0, len(r.pending))
	for _, cancel := range r.pending {
		cancels = append(cancels, cancel)
	}
	r.mutex.Unlock()

	for _, cancel := range cancels {
		cancel()
	}
	for _, session := range sessions {
		r.dispatch(session.forceClose)
	}
}

// Wait は全停止処理の完了を待つ。
func (r *Registry) Wait() error {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	if r.waited {
		return r.waitErr
	}
	if r.waiting {
		for !r.waited {
			r.condition().Wait()
		}
		return r.waitErr
	}
	r.waiting = true

	for {
		for r.outstanding > 0 || len(r.pending) > 0 {
			r.condition().Wait()
		}
		sessions := append([]*Session(nil), r.sessions...)
		r.mutex.Unlock()
		for _, session := range sessions {
			<-session.done
		}
		r.mutex.Lock()
		if r.outstanding == 0 && len(r.pending) == 0 && len(r.sessions) == len(sessions) {
			break
		}
	}

	r.waitErr = errors.Join(r.joined...)
	r.waited = true
	r.condition().Broadcast()
	return r.waitErr
}
