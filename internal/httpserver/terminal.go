package httpserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/platform"
	"sshc/internal/snippets"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/terminalopen"
	"sshc/internal/terminalrestore"
	"sshc/internal/terminalworkspace"
	"sshc/internal/validate"
)

// StreamPath は、ブラウザがターミナルの生 I/O を運ぶ場所である。
//
// これは意図的に /api/ の下に置かれていない。ブラウザは WebSocket の
// ハンドシェイクにカスタムヘッダを付けられない。Security ミドルウェアは
// /api/ 配下の要求すべてに X-SSHC-CSRF を要求するので、そこに置いた
// アップグレードは必ず弾かれる。代わりに、直前の CSRF 付き要求が発行した
// 使い捨てのチケットで認可する。/cli/connect のエンドポイントが
// /api/ の外にあるのと同じ規則である。
const StreamPath = "/terminal/stream"

// TerminalHandlers は、埋め込みターミナルのセッションを提供する。
type TerminalHandlers struct {
	Registry *terminal.Registry
	Tickets  *terminal.Tickets
	// WatchLock は Vault のロックの状態を返す。入出力（Stream）が、ロック中の接続を断り、接続したあとの
	// ロックで切るために使う。nil は安全側としてロック中と扱う。
	WatchLock vaultLockWatch
	// WatchSession は、サインインのセッションの状態を返す。入出力（Stream）が、チケットを求めたセッションが
	// 失効していれば断り、接続したあとの失効で切るために使う。nil は安全側としてサインインしていないと扱う。
	WatchSession sessionRevocationWatch
	Snippets     *snippets.Service
	Actions      ActionHandlers
	// Connect は、alias ひとつ分の対話セッションを開く。
	//
	// 外部の ssh は起動しない。プロセス内で SSH 接続を行うため、確保する
	// PTY も無い。nil なら SSH のセッションは開けない。
	Connect terminalopen.Connector
	// Shell はローカルシェルの絶対パスを解決する。
	Shell func() (string, error)
	// ShellProfiles returns only executables detected and validated on this machine.
	ShellProfiles func() []platform.ShellProfile
	// DefaultShellProfile returns the persisted stable ID. Empty means machine default.
	DefaultShellProfile func() string
	// Environment は、セッションが継ぐ環境である。これはユーザーが自分で行った
	// であろう接続なので、検査が使う最小環境ではなくユーザー本人の環境を継ぐ。
	Environment func() []string
	// StartDirectory は、ローカルシェルが始まる場所を返す。
	//
	// 継がない。エンジンの作業ディレクトリは、それを起動したものが
	// たまたま居た場所である。シェルから起こせばその作業ディレクトリ、
	// launchd から起こせば `/` になる。ユーザーはそのどれも選んでいない。
	//
	// 関数なのは、設定が動いている最中に変わるからである。起動時に一度だけ
	// 読むと、変えたユーザーは次にターミナルを開いても前の場所に立つ。nil ならこの
	// プロセスの作業ディレクトリを継ぐ。
	StartDirectory func() string
	// ExpectedOrigin は、アップグレードで完全一致を求める値である。
	ExpectedOrigin string
	// Connected は、SSH接続とstream ticketの作成が成功したあとに呼ぶ。
	// 履歴の失敗で接続を失わせないため、エラーは呼び出し側が処理する。
	Connected func(alias string)
	// Workspaces は、セッションをまとめるワークスペースの定義を持つ。nil なら
	// ワークスペースの受け口を登録せず、セッションはすべて default に入る。
	Workspaces *terminalworkspace.Service
	// RestoreOffers は、前のエンジンが止まったときに開いていたセッションを持つ。nil なら
	// 開き直しの受け口を登録しない。
	RestoreOffers *terminalrestore.Service
	// RestartPrograms は、開き直すときに、前のシェルで走っていたプログラムを同じ会話で起動し直すかを選ばせるかを
	// 返す（ターミナルの設定の restartPrograms）。nil なら選ばせない。
	RestartPrograms func() bool
	// Startup は、alias に割り当てた起動スニペットを、この接続で送るかを決める。
	// コマンドは変数（シークレットを含む）を展開したもので、認証とリモートシェルの
	// 起動が済んでから送る。送らない理由の案内も、同じ時点でターミナルへ書く。
	Startup func(alias string) terminalopen.StartupSnippet
	// ResolveTarget は、alias をこのエンジンの SSH の設定で解決する。接続はしない。
	// nil なら行き先の受け口は alias_unresolvable で断る。
	ResolveTarget func(alias string) (sshclient.Target, error)
	// TypedPasswords は、ターミナルで打ったパスワードを保存するかの答えを受け取る。
	TypedPasswords TypedPasswordAnswers
}

// TypedPasswordAnswers は、ターミナルで打ったパスワードを保存するかの答えを受け取る先である。
type TypedPasswordAnswers interface {
	SaveTypedPassword(typed terminal.TypedPassword) error
	DeclineTypedPassword(typed terminal.TypedPassword) error
}

func registerTerminalRoutes(engine *echo.Echo, handlers TerminalHandlers) {
	engine.GET("/api/v1/terminal/sessions", handlers.List)
	engine.GET("/api/v1/terminal/waiting-programs", handlers.WaitingPrograms)
	engine.GET("/api/v1/terminal/kept-shells", handlers.KeptShells)
	engine.GET("/api/v1/terminal/shell-profiles", handlers.ListShellProfiles)
	engine.GET("/api/v1/terminal/destinations/:connectionAlias", handlers.Destination)
	engine.POST("/api/v1/terminal/sessions", handlers.Open)
	if handlers.Snippets != nil && handlers.Actions.Sessions != nil {
		engine.POST("/api/v1/terminal/commands/preview", handlers.PreviewCommand)
		engine.POST("/api/v1/terminal/commands", handlers.DispatchCommand)
	}
	engine.POST("/api/v1/terminal/sessions/:id/stream", handlers.Ticket)
	engine.POST("/api/v1/terminal/sessions/:id/reconnect", handlers.Reconnect)
	engine.POST("/api/v1/terminal/sessions/:id/reconnect/stop", handlers.StopReconnecting)
	engine.POST("/api/v1/terminal/sessions/:id/host-key", handlers.AnswerHostKey)
	engine.POST("/api/v1/terminal/sessions/:id/password-save", handlers.AnswerPasswordSave)
	engine.POST("/api/v1/terminal/sessions/:id/forwards", handlers.StartForward)
	engine.POST("/api/v1/terminal/sessions/:id/forwards/:forwardId/retry", handlers.RetryForward)
	engine.DELETE("/api/v1/terminal/sessions/:id/forwards/:forwardId", handlers.StopForward)
	engine.GET("/api/v1/terminal/sessions/:id/control", handlers.Control)
	engine.GET("/api/v1/terminal/sessions/:id/directory", handlers.Directory)
	engine.GET("/api/v1/terminal/sessions/:id/program-statuses", handlers.ProgramStatuses)
	engine.GET("/api/v1/terminal/sessions/:id/conversation", handlers.Conversation)
	engine.GET("/api/v1/terminal/sessions/:id/conversation/id", handlers.ConversationID)
	engine.GET("/api/v1/terminal/sessions/:id/conversation/images/:image", handlers.ConversationImage)
	engine.POST(conversationImagesRoute, handlers.AttachConversationImage)
	engine.PUT("/api/v1/terminal/sessions/:id/title", handlers.SetTitle)
	engine.DELETE("/api/v1/terminal/sessions/:id", handlers.Close)
	engine.POST("/api/v1/terminal/sessions/:id/close", handlers.CloseWithUndo)
	engine.POST("/api/v1/terminal/sessions/:id/undo-close", handlers.UndoClose)
	engine.GET(StreamPath, handlers.Stream)
	if handlers.Workspaces != nil {
		registerTerminalWorkspaceRoutes(engine, handlers)
	}
	if handlers.RestoreOffers != nil {
		registerTerminalRestoreRoutes(engine, handlers)
	}
}

// maxSessionIdentifier は、パスから受け取る識別子の長さを制限する。
const maxSessionIdentifier = 64

// sessionIDParam は、パスの :id を、登録簿に尋ねてよいセッションの識別子として返す。
// 空か長すぎれば false を返す。そういう識別子のセッションは無いので、呼び出し側は 404 にする。
func sessionIDParam(c *echo.Context) (string, bool) {
	return identifierParam(c, "id")
}

// identifierParam は、パスの name の値を、長さを確かめた識別子として返す。
func identifierParam(c *echo.Context, name string) (string, bool) {
	id := c.Param(name)
	return id, id != "" && len(id) <= maxSessionIdentifier
}

// sessionTimeFormat は、セッションの始まりと終わりの時刻の書き方である。画面はこの差でシェルが開いて
// すぐ終わったか（250 ms 未満）を見るので、秒まででは同じ秒の中で終わったセッションがみな該当してしまう。
const sessionTimeFormat = "2006-01-02T15:04:05.000Z07:00"

func describeSession(view terminal.View) api.TerminalSession {
	described := api.TerminalSession{
		Id:          view.ID,
		Kind:        api.TerminalSessionKind(view.Kind),
		Title:       view.Title,
		WorkspaceId: view.Workspace,
		StartedAt:   view.Started.UTC().Format(sessionTimeFormat),
		State:       api.TerminalSessionState(view.State),
		Problem:     view.Problem,
		Presentation: &api.TerminalPresentation{
			DisplayTitle: view.Presentation.DisplayTitle,
			TitleSource:  api.TerminalPresentationTitleSource(view.Presentation.TitleSource),
			TitlePinned:  view.Presentation.TitlePinned,
		},
	}
	if program := view.Presentation.Program; program != "" {
		described.Presentation.Program = &program
	}
	if directory := view.Presentation.Directory; directory != "" {
		described.Presentation.Directory = &directory
	}
	if home := view.Presentation.HomeDirectory; home != "" {
		described.Presentation.HomeDirectory = &home
	}
	if view.ShellProfile != "" {
		described.ShellProfileId = &view.ShellProfile
	}
	if view.WorkingDirectory != "" {
		described.WorkingDirectory = &view.WorkingDirectory
	}
	notificationVersion := int(view.NotificationVersion)
	described.NotificationVersion = &notificationVersion
	if view.LastNotification != nil {
		described.LastNotification = &api.TerminalNotification{
			Title:      view.LastNotification.Title,
			Body:       view.LastNotification.Body,
			OccurredAt: view.LastNotification.OccurredAt.UTC(),
		}
		if finished := view.LastNotification.FinishedCommand; finished != nil {
			described.LastNotification.FinishedCommand = &api.TerminalFinishedCommand{
				Seconds:  int(finished.Duration.Round(time.Second) / time.Second),
				ExitCode: finished.ExitCode,
			}
		}
	}
	if view.Reconnect != nil {
		described.Reconnect = &api.TerminalReconnect{
			Attempt: view.Reconnect.Attempt,
			Limit:   view.Reconnect.Limit,
			RetryAt: view.Reconnect.RetryAt.UTC(),
			Problem: view.Reconnect.Problem,
		}
		if view.Reconnect.WaitingForNetwork {
			waiting := true
			described.Reconnect.WaitingForNetwork = &waiting
		}
	}
	if view.Resume != nil {
		described.Resume = &api.TerminalResumeHint{Program: view.Resume.Program, Command: view.Resume.Command}
	}
	if view.Progress != nil {
		described.Progress = describeConnectionProgress(*view.Progress)
	}
	if view.HostKeyQuestion != nil {
		described.HostKeyQuestion = describeHostKeyQuestion(*view.HostKeyQuestion)
	}
	if view.HostKeyChange != nil {
		described.HostKeyChange = describeHostKeyChange(*view.HostKeyChange)
	}
	if view.AwaitingPrompt {
		described.AwaitingPrompt = &view.AwaitingPrompt
	}
	if view.PasswordSaveQuestion {
		described.PasswordSaveQuestion = &view.PasswordSaveQuestion
	}
	if view.ProgramProgress != nil {
		var progress any
		if view.ProgramProgress.State == terminal.ProgramProgressIndeterminate {
			progress = api.TerminalIndeterminateProgress{State: api.Indeterminate}
		} else {
			progress = api.TerminalDeterminateProgress{
				State: api.TerminalDeterminateProgressState(view.ProgramProgress.State), Percent: view.ProgramProgress.Percent,
			}
		}
		// Both variants contain only strings and integers; JSON encoding cannot fail.
		described.ProgramProgress = new(json.RawMessage)
		*described.ProgramProgress, _ = json.Marshal(progress)
	}
	if view.ProgramStatus != nil {
		described.ProgramStatus = describeProgramStatus(*view.ProgramStatus)
	}
	if view.MainProgramStatus != nil {
		described.MainProgramStatus = describeProgramStatus(*view.MainProgramStatus)
	}
	if view.Alias != "" {
		alias := view.Alias
		described.Alias = &alias
	}
	if len(view.Forwards) > 0 {
		forwards := make([]api.TerminalForward, 0, len(view.Forwards))
		for _, forward := range view.Forwards {
			forwards = append(forwards, api.TerminalForward{
				Id: forward.ID, Kind: forward.Kind, Listen: forward.Listen,
				To: forward.To, Problem: forward.Problem, Temporary: forward.Temporary,
			})
		}
		described.Forwards = &forwards
	}
	if view.Exited != nil {
		described.Exited = &api.TerminalExit{
			Code:   view.Exited.Code,
			Signal: view.Exited.Signal,
			At:     view.Exited.At.UTC().Format(sessionTimeFormat),
		}
		if view.Exited.TransportLost {
			connectionLost := true
			described.Exited.ConnectionLost = &connectionLost
		}
	}
	return described
}

// StartForward opens a loopback-only temporary forward on a connected SSH session.
func (h TerminalHandlers) StartForward(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	var request api.StartTerminalForwardRequest
	if err := decodeJSON(c, &request); err != nil || (request.Kind != "local" && request.Kind != "remote" && request.Kind != "dynamic") {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	destination := ""
	if request.Destination != nil {
		destination = *request.Destination
	}
	checkDestination, ok := checkDestinationParam(c)
	// 0 は、エンジンが空いているポートを選ぶ（local・dynamic だけ）。
	if !ok || request.ListenPort < 0 || request.ListenPort > 65535 || (request.ListenPort == 0 && request.Kind == "remote") || len(destination) > 512 ||
		(request.Kind != "dynamic" && destination == "") ||
		(request.Kind == "dynamic" && destination != "") {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	forward, err := h.Registry.StartForward(c.Request().Context(), id, terminal.ForwardRequest{
		Kind: string(request.Kind), ListenPort: strconv.Itoa(request.ListenPort), Destination: destination,
		CheckDestination: checkDestination,
	})
	if err != nil {
		return terminalForwardProblem(c, err, forward.Problem)
	}
	return c.JSON(http.StatusCreated, h.list())
}

// checkDestinationParam は、転送を開く要求の checkDestination（開く前に転送先へつないでみるか）を読む。無ければ
// false。読めない値なら ok が false。本文の項目にしないのは、この項目を知らない実行先のエンジン（互換の番号が
// 同じ前のバージョン）が、本文の知らない項目を断るためである。問いの項目なら、確かめずに開くだけで済む。
func checkDestinationParam(c *echo.Context) (checkDestination bool, ok bool) {
	raw := c.QueryParam("checkDestination")
	if raw == "" {
		return false, true
	}
	parsed, err := strconv.ParseBool(raw)
	return parsed, err == nil
}

// RetryForward は、開けなかった保存済みの転送を、今の接続で開き直す。
func (h TerminalHandlers) RetryForward(c *echo.Context) error {
	id, sessionOK := sessionIDParam(c)
	forwardID, forwardOK := identifierParam(c, "forwardId")
	if !sessionOK || !forwardOK {
		return problem(c, http.StatusNotFound, "terminal_forward_not_found")
	}
	forward, err := h.Registry.RetryForward(id, forwardID)
	if err != nil {
		return terminalForwardProblem(c, err, forward.Problem)
	}
	return c.JSON(http.StatusOK, h.list())
}

// StopForward closes one listener without ending the owning terminal session.
func (h TerminalHandlers) StopForward(c *echo.Context) error {
	id, sessionOK := sessionIDParam(c)
	forwardID, forwardOK := identifierParam(c, "forwardId")
	if !sessionOK || !forwardOK {
		return problem(c, http.StatusNotFound, "terminal_forward_not_found")
	}
	if err := h.Registry.StopForward(id, forwardID); err != nil {
		return terminalForwardProblem(c, err, "")
	}
	return c.JSON(http.StatusOK, h.list())
}

// terminalForwardProblem は、転送の操作の失敗を problem にする。reason は、待ち受けを開けなかった理由か、
// 転送先へつなげなかった理由の語（terminal.ForwardProblem*）で、画面が訳す。Go のエラーの文は補足として
// detail に入れる。
func terminalForwardProblem(c *echo.Context, err error, reason string) error {
	switch {
	case errors.Is(err, terminal.ErrNotFound):
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	case errors.Is(err, terminal.ErrForwardNotFound):
		return problem(c, http.StatusNotFound, "terminal_forward_not_found")
	case errors.Is(err, terminal.ErrInvalidForward):
		return problem(c, http.StatusUnprocessableEntity, "invalid_terminal_forward")
	case errors.Is(err, terminal.ErrNotConnected), errors.Is(err, terminal.ErrForwardUnavailable):
		return problem(c, http.StatusConflict, "terminal_forward_unavailable")
	case errors.Is(err, terminal.ErrForwardUnreachable):
		return problemWith(c, http.StatusConflict, problemPayload{
			Code: "terminal_forward_unreachable", Reason: reason, Detail: boundedProblemDetail(err.Error()),
		})
	default:
		if reason == "" && errors.Is(err, context.DeadlineExceeded) {
			reason = terminal.ForwardProblemRemoteTimeout
		}
		return problemWith(c, http.StatusConflict, problemPayload{
			Code: "terminal_forward_bind_failed", Reason: reason, Detail: boundedProblemDetail(err.Error()),
		})
	}
}

func (h TerminalHandlers) list() api.TerminalSessionList {
	views := h.Registry.Sessions()
	sessions := make([]api.TerminalSession, 0, len(views))
	for _, view := range views {
		sessions = append(sessions, describeSession(view))
	}
	list := api.TerminalSessionList{Sessions: sessions, MaxSessions: h.Registry.MaxSessions()}
	if closed := describeClosedSessions(h.Registry.ClosedSessions()); len(closed) > 0 {
		list.Closed = &closed
	}
	if h.RestoreOffers != nil {
		if id := h.RestoreOffers.OfferID(); id != "" {
			list.RestoreOffer = &id
		}
	}
	return list
}

// List は、生存と終了済みの両方を返す。
//
// 終了したセッションが残るのは、最後の出力を読めるようにするためである。ssh が
// 接続できなかった理由が読めるのは、そこだけになる。
func (h TerminalHandlers) List(c *echo.Context) error {
	return c.JSON(http.StatusOK, h.list())
}

// Open はセッションを開き、そのストリームのための使い捨てチケットを返す。
//
// action token は要求しない。Vault のロックが解除されていることだけを条件とする。
// ターミナルを開くたびに確認を求めない操作性を取り、ロックを解除したページを
// 操れる者は確認なしで shell を開けるという危険を受け入れた。この判断は
// docs/design.md に書いてある。
func (h TerminalHandlers) Open(c *echo.Context) error {
	var request api.OpenTerminalSessionRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	kind := terminal.Kind(request.Kind)
	if !terminal.ValidKind(kind) {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}

	// 寸法が送られなければゼロのまま渡し、terminal.Registry の既定の寸法に任せる。
	var size terminal.Size
	if request.Cols != nil && request.Rows != nil {
		// uint16 へ切り詰める前に検査する。65616 を uint16 にすると 80 になり、
		// 範囲外の値が別の寸法として通ってしまう。
		candidate := terminal.Size{Cols: clampDimension(*request.Cols), Rows: clampDimension(*request.Rows)}
		if !candidate.Valid() {
			return problem(c, http.StatusBadRequest, "invalid_terminal_size")
		}
		size = candidate
	}

	workspace, err := h.openingWorkspace(request.WorkspaceId)
	if err != nil {
		return terminalWorkspaceProblem(c, err)
	}
	opening := terminalopen.Request{
		Kind: kind, ShellProfile: request.ProfileId, WorkingDirectory: request.Cwd, Workspace: workspace, Size: size,
	}
	opening.Alias, err = openingTarget(request)
	if err != nil {
		return h.startProblem(c, err)
	}
	session, err := h.opener().Open(c.Request().Context(), opening)
	if err != nil {
		return h.startProblem(c, err)
	}

	ticket, err := h.Tickets.Issue(terminal.TicketClaim{SessionID: session.ID(), Requester: sessionOf(c)})
	if err != nil {
		// チケットを出せなければ誰も接続できない。開いたものは閉じる。
		_ = h.Registry.Close(session.ID())
		return unexpectedProblem(c, "terminal_start_failed", err)
	}
	return c.JSON(http.StatusCreated, api.OpenTerminalSessionResponse{
		Session: describeSession(session.View()), StreamTicket: ticket,
	})
}

// openingTarget は、要求が開く先を返す。接続名は接続名の検証だけを、保存していない接続先はその形の
// 検証だけを通す。どちらかひとつしか受け付けない。どちらも無ければ空を返し、開く側が要るかを決める。
func openingTarget(request api.OpenTerminalSessionRequest) (string, error) {
	switch {
	case request.Alias != nil && request.Destination != nil:
		return "", validate.ErrUnsafeAlias
	case request.Destination != nil:
		if _, direct := validate.ParseDirectDestination(*request.Destination); !direct {
			return "", validate.ErrUnsafeAlias
		}
		return *request.Destination, nil
	case request.Alias != nil:
		return *request.Alias, validate.Alias(*request.Alias)
	}
	return "", nil
}

// SetTitle は、ユーザーが付けた名前で一覧とペインの表示名を固定する。title が null なら
// 固定を外し、プログラムが OSC で付けた名前か接続先の名前へ戻す。
//
// 変わるのは表示だけである。走っているプロセスにも、ssh の相手にも、この
// セッションの識別子にも触れない。名前が要るのは、同じ相手へ複数本開いたときに
// 行が見分けられなくなるからである。
//
// 名前は metadata へ保存しない。セッションは現在のプロセス内でだけ有効である。エンジンが
// 止まるときだけ、開き直すための記録（terminalrestore）に、このマシンにだけ残す。
func (h TerminalHandlers) SetTitle(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	var rawRequest struct {
		Title json.RawMessage `json:"title"`
	}
	if err := decodeJSON(c, &rawRequest); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if len(rawRequest.Title) == 0 {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	request := api.SetTerminalSessionTitleRequest{}
	if string(rawRequest.Title) != "null" {
		var title string
		if json.Unmarshal(rawRequest.Title, &title) != nil {
			return problem(c, http.StatusBadRequest, "invalid_request")
		}
		request.Title = &title
	}
	var err error
	if request.Title == nil {
		err = h.Registry.UnpinTitle(id)
	} else {
		err = h.Registry.Rename(id, *request.Title)
	}
	switch {
	case errors.Is(err, terminal.ErrNotFound):
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	case errors.Is(err, terminal.ErrInvalidTitle):
		return problem(c, http.StatusBadRequest, "invalid_terminal_title")
	case err != nil:
		return unexpectedProblem(c, "terminal_rename_failed", err)
	}
	return c.JSON(http.StatusOK, h.list())
}

// opener は、このハンドラの配線でセッションを組み立てる terminalopen.Opener である。
func (h TerminalHandlers) opener() terminalopen.Opener {
	return terminalopen.Opener{
		Registry: h.Registry, Connect: h.Connect, Shell: h.Shell,
		ShellProfiles: h.ShellProfiles, DefaultShellProfile: h.DefaultShellProfile,
		Environment: h.Environment, StartDirectory: h.StartDirectory,
		Startup: h.Startup, Connected: h.Connected, RequireWorkspace: h.requireWorkspace,
		ReconnectError: reconnectError, ReconnectStopNotice: reconnectStopNotice, ReopenFailureText: sshclient.FailureSentence,
	}
}

// reconnectError は、再接続の失敗のうち、ユーザーの操作が要るもの（設定を直すなど）では
// 再接続をやめ、その理由の語を返す。ほかの失敗は試し直す。
func reconnectError(err error) (bool, string) {
	if code, requiresAction := connectProblem(err); requiresAction {
		return false, code
	}
	return true, connectFailureProblem(err)
}

func (h TerminalHandlers) ListShellProfiles(c *echo.Context) error {
	profiles, chosen := h.opener().ShellProfileChoices()
	answer := api.LocalShellProfileList{Profiles: make([]api.LocalShellProfile, 0, len(profiles))}
	for _, profile := range profiles {
		answer.Profiles = append(answer.Profiles, api.LocalShellProfile{
			Id: profile.ID, Label: profile.Label, Path: profile.Path,
			// API は配列を約束する。引数の無いシェルを null で返すと、画面は一覧ごと断る。
			Arguments: append([]string{}, profile.Arguments...), Default: profile.ID == chosen,
		})
	}
	return c.JSON(http.StatusOK, answer)
}

// startProblem は、開けなかった理由を、ユーザーが次に何をすればよいか分かる形に変える。
func (h TerminalHandlers) startProblem(c *echo.Context, err error) error {
	switch {
	case errors.Is(err, terminal.ErrSessionLimit):
		// 暗黙に古いセッションを閉じることはしない。
		return problem(c, http.StatusConflict, "terminal_session_limit")
	case errors.Is(err, validate.ErrUnsafeAlias), errors.Is(err, terminalopen.ErrMissingAlias):
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	case errors.Is(err, terminal.ErrInvalidRemoteWorkingDirectory):
		// SFTP で開いているフォルダの名前は接続先が決める。制御文字を含む名前は
		// cd の行に書けないので、そのフォルダでは開けないと伝える。
		return problem(c, http.StatusBadRequest, "remote_working_directory_unsupported")
	case errors.Is(err, terminal.ErrInvalidLocalWorkingDirectory):
		return problem(c, http.StatusBadRequest, "local_working_directory_unavailable")
	case errors.Is(err, platform.ErrUnknownShellProfile):
		return problem(c, http.StatusBadRequest, "local_shell_profile_unavailable")
	}
	// 設定により接続できない場合は、その理由を返す。
	// 「開けませんでした」だけでは、次に何をすればよいか分からない。
	if code, named := connectProblem(err); named {
		return problem(c, http.StatusUnprocessableEntity, code)
	}
	return unexpectedProblem(c, "terminal_start_failed", err)
}

// Ticket は、すでに開いているセッションへ接続し直すためのチケットを出す。
//
// チケットは単回使用のため、ページを再読み込みしたクライアントへ新しい値を発行する。
// PTY は engine 内で継続しており、新しいチケットで再接続できる。
//
// 終了済みセッションにも発行し、残っている出力を再表示できるようにする。
func (h TerminalHandlers) Ticket(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	session, ok := h.Registry.Lookup(id)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	cursor, ok := terminalStreamCursor(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "invalid_terminal_cursor")
	}
	if !session.CanAttachFrom(cursor) {
		return problem(c, http.StatusConflict, "terminal_cursor_ahead")
	}
	ticket, err := h.Tickets.Issue(terminal.TicketClaim{SessionID: session.ID(), Cursor: cursor, Requester: sessionOf(c)})
	if err != nil {
		return unexpectedProblem(c, "terminal_start_failed", err)
	}
	return c.JSON(http.StatusCreated, api.TerminalStreamTicket{StreamTicket: ticket})
}

func terminalStreamCursor(c *echo.Context) (uint64, bool) {
	raw := c.QueryParam("cursor")
	if raw == "" {
		return 0, true
	}
	cursor, err := strconv.ParseUint(raw, 10, 64)
	return cursor, err == nil
}

// Reconnect は終了済みSSHセッションを、同じID、pane、scrollbackを保って
// 新しいshellとして開き直す。host keyと認証は保存済みのOpenの処理で再検査する。
func (h TerminalHandlers) Reconnect(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	_, err := h.Registry.Reconnect(c.Request().Context(), id)
	switch {
	case errors.Is(err, terminal.ErrNotFound):
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	case errors.Is(err, terminal.ErrReconnectUnavailable):
		return problem(c, http.StatusConflict, "terminal_reconnect_unavailable")
	case errors.Is(err, terminal.ErrSessionLimit):
		return problem(c, http.StatusConflict, "terminal_session_limit")
	case errors.Is(err, terminal.ErrShuttingDown):
		return problem(c, http.StatusServiceUnavailable, "terminal_start_failed")
	case err != nil:
		return h.startProblem(c, err)
	}
	return c.JSON(http.StatusOK, h.list())
}

// StopReconnecting は自動再接続の待機を止める。プロセスは既に無いので、
// セッションは終了として一覧に残り、手動の再接続と閉じる操作だけが残る。
func (h TerminalHandlers) StopReconnecting(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	err := h.Registry.StopReconnecting(c.Request().Context(), id)
	switch {
	case errors.Is(err, terminal.ErrNotFound):
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	case errors.Is(err, terminal.ErrNotReconnecting):
		return problem(c, http.StatusConflict, "terminal_not_reconnecting")
	case err != nil:
		return unexpectedProblem(c, "terminal_reconnect_stop_failed", err)
	}
	return c.JSON(http.StatusOK, h.list())
}

// AnswerHostKey は、接続中のセッションが待っている、known_hosts に無いホスト鍵の問いに、
// 画面のボタンから答える。その鍵についての問いをもう待っていなければ 409 を返し、何も書かない。
func (h TerminalHandlers) AnswerHostKey(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	answer, ok := decodeHostKeyAnswer(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	err := h.Registry.AnswerHostKey(id, answer.Fingerprint, answer.Accept)
	switch {
	case errors.Is(err, terminal.ErrNotFound):
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	case errors.Is(err, terminal.ErrNoHostKeyQuestion):
		return problem(c, http.StatusConflict, "terminal_no_host_key_question")
	case err != nil:
		return unexpectedProblem(c, "terminal_host_key_answer_failed", err)
	}
	return c.JSON(http.StatusOK, h.list())
}

// AnswerPasswordSave は、ターミナルで打ったパスワードを Vault に保存するかの問いに答える。
// もう待っていなければ 409 を返す。保存できなかったときは問いを開いたままにする。
func (h TerminalHandlers) AnswerPasswordSave(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	answer, ok := decodePasswordSaveAnswer(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	err := h.Registry.AnswerPasswordSave(id, func(typed terminal.TypedPassword) error {
		if answer.Save {
			return h.TypedPasswords.SaveTypedPassword(typed)
		}
		return h.TypedPasswords.DeclineTypedPassword(typed)
	})
	switch {
	case errors.Is(err, terminal.ErrNotFound):
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	case errors.Is(err, terminal.ErrNoPasswordSaveQuestion):
		return problem(c, http.StatusConflict, "terminal_no_password_save_question")
	case err != nil:
		return connectionProblem(c, err)
	}
	return c.JSON(http.StatusOK, h.list())
}

// decodePasswordSaveAnswer は、問いへの答えを読む。形が違えば false を返す。save を省いた答えを
// 「保存しない」と読まない。
func decodePasswordSaveAnswer(c *echo.Context) (api.TerminalPasswordSaveAnswer, bool) {
	var request struct {
		Save json.RawMessage `json:"save"`
	}
	if err := decodeJSON(c, &request); err != nil || len(request.Save) == 0 {
		return api.TerminalPasswordSaveAnswer{}, false
	}
	var answer api.TerminalPasswordSaveAnswer
	if json.Unmarshal(request.Save, &answer.Save) != nil {
		return api.TerminalPasswordSaveAnswer{}, false
	}
	return answer, true
}

// Close は、ユーザーが閉じたセッションを一覧から消す。生きていれば、終わるのを
// 待たずに強制停止する。止められなければ一覧に残して terminal_close_failed を返す。
func (h TerminalHandlers) Close(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	if err := h.Registry.Close(id); err != nil {
		if errors.Is(err, terminal.ErrNotFound) {
			return problem(c, http.StatusNotFound, "terminal_session_not_found")
		}
		return unexpectedProblem(c, "terminal_close_failed", err)
	}
	// 使われなかったチケットを、もう閉じたセッションに向けたまま残さない。
	h.Tickets.Forget(id)
	return c.JSON(http.StatusOK, h.list())
}

// describeConnectionProgress は、接続の段階を API の形にする。ターミナルと SFTP の接続で同じ形を使う。
// describeProgramStatus leaves out what the program did not say.
func describeProgramStatus(status terminal.ProgramStatus) *api.TerminalProgramStatus {
	described := &api.TerminalProgramStatus{
		State:     api.TerminalProgramStatusState(status.State),
		Progress:  status.Progress,
		Version:   int(status.Version),
		ChangedAt: status.ChangedAt.UTC(),
	}
	if status.Kind != "" {
		kind := api.TerminalProgramStatusKind(status.Kind)
		described.Kind = &kind
	}
	if status.App != "" {
		described.App = stringPointer(status.App)
	}
	if status.Title != "" {
		described.Title = stringPointer(status.Title)
	}
	if status.Message != "" {
		described.Message = stringPointer(status.Message)
	}
	return described
}

func describeConnectionProgress(progress terminal.ConnectionProgress) *api.TerminalConnectionProgress {
	return &api.TerminalConnectionProgress{
		Phase: api.TerminalConnectionProgressPhase(progress.Phase),
		Alias: progress.Alias, HostName: progress.HostName,
		User: progress.User, Hop: progress.Hop, Hops: progress.Hops,
	}
}
