package httpserver

import (
	"context"
	"errors"
	"net"
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/remoteengine"
	"sshc/internal/validate"
)

// RemoteEngineDirectory は、実行先に足した接続先のエンジンを持ち、そのターミナルを取り次ぐ。
type RemoteEngineDirectory interface {
	// RemoteEngineOpener は、CLI の sshc open <接続名> が使う。
	RemoteEngineOpener
	Engines() ([]remoteengine.Engine, error)
	// AddEngine は、接続名 alias の接続先を足す。ほかの操作は、足した実行先を RunTarget.ID で指す。
	AddEngine(ctx context.Context, alias string) (remoteengine.RunTarget, error)
	ChooseScreenPreset(runTarget, presetID string) error
	// Connected は、runTarget へ今接続しているかを、接続を始めずに答える。
	Connected(runTarget string) bool
	RemoveEngine(runTarget string) error
	EngineStatus(ctx context.Context, runTarget string) (remoteengine.Status, error)
	StartAction(ctx context.Context, runTarget string, action remoteengine.EngineAction) (uint64, error)
	ActionLog(runTarget string, cursor uint64, limit int) (remoteengine.ActionLogRead, error)
	UnlockVault(ctx context.Context, runTarget, passphrase string) error
	ForwardAPI(w http.ResponseWriter, r *http.Request, runTarget, remotePath string) error
	// ForwardSlowAPI は、接続先がよそのマシンを待ってから答える操作を、長い上限で取り次ぐ。
	ForwardSlowAPI(w http.ResponseWriter, r *http.Request, runTarget, remotePath string) error
	// ForwardFileAPI は、ファイルの中身を運ぶ操作を、要求と答えの本文を流して取り次ぐ。
	ForwardFileAPI(w http.ResponseWriter, r *http.Request, runTarget, remotePath string) error
	// ForwardMediaAPI は、トークン無しで読めるメディアを取り次ぎ、音声か動画の答えだけを渡す。
	ForwardMediaAPI(w http.ResponseWriter, r *http.Request, runTarget, remotePath string) error
	// DialRunTargetLoopback は、実行先の 127.0.0.1:port へ、取り次ぎの SSH の接続の上で TCP を開く。
	DialRunTargetLoopback(ctx context.Context, runTarget string, port int) (net.Conn, error)
	// CallAPI は、実行先のエンジンのターミナルの API へ要求を送り、答えを溜めて返す。転送を開く要求と、
	// 転送を中継している実行先へのブラウザの要求の取り次ぎに使う。
	CallAPI(ctx context.Context, runTarget string, call remoteengine.APICall) (remoteengine.APIAnswer, error)
	ForwardTerminalStream(w http.ResponseWriter, r *http.Request, runTarget string) error
}

// RemoteEngineHandlers は、画面が実行先を選ぶための受け口と、選んだ実行先のターミナルの
// 受け口である。
type RemoteEngineHandlers struct {
	Engines RemoteEngineDirectory
	// ExpectedOrigin は、取り次ぐ WebSocket で完全一致を求めるこのマシンの Origin である。
	ExpectedOrigin string
	// forwards は、実行先のセッションの転送を、このマシンの待ち受けからつなぐ中継である。
	forwards *runTargetForwardRelays
}

// enginesPrefix は、実行先のエンジンの受け口の頭である。:runTarget のあとのパスは、
// 接続先のエンジンの /api/v1/… へそのまま取り次ぐ。
const enginesPrefix = "/api/v1/engines"

// registerRemoteEngineRoutes は、実行先のエンジンの受け口を登録する。取り次ぐのは、画面が
// リモートセッションの実行先のものとして出す操作だけで、名指しで書いたものに限る。ターミナルの
// 操作はここに、ほかの画面の操作は forwardedRoutes に書く。制御用の読み取りは取り次がない
// （画面が出さない）。ここのルートは契約の検査がソースから読むので、一本ずつ書く。
func registerRemoteEngineRoutes(engine *echo.Echo, handlers RemoteEngineHandlers) {
	// 登録する受け口はどれも handlers の写しを持つので、共有する状態は登録の前に作る。
	if handlers.forwards == nil {
		handlers.forwards = newRunTargetForwardRelays()
	}
	engine.GET("/api/v1/engines", handlers.List)
	engine.POST("/api/v1/engines", handlers.Add)
	engine.DELETE("/api/v1/engines/:runTarget", handlers.Remove)
	engine.PUT("/api/v1/engines/:runTarget/screen-preset", handlers.ChooseScreenPreset)
	engine.GET("/api/v1/engines/:runTarget/status", handlers.Status)
	engine.POST("/api/v1/engines/:runTarget/control", handlers.Control)
	engine.GET("/api/v1/engines/:runTarget/control/log", handlers.ActionLog)
	engine.POST("/api/v1/engines/:runTarget/vault/unlock", handlers.UnlockVault)
	engine.GET("/api/v1/engines/:runTarget/terminal/sessions", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/kept-shells", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/shell-profiles", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/machine", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/destinations/:connectionAlias", handlers.ForwardTerminal)
	// クイックコマンドと一括送信。スニペットは実行先のもので、展開（変数・シークレット）と確認のトークンも
	// 実行先のエンジンがする。
	engine.POST("/api/v1/engines/:runTarget/terminal/commands/preview", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/commands", handlers.ForwardTerminal)
	// 転送は取り次がない。このマシンで待ち受け、実行先のポートへ SSH の接続の上でつなぐ
	// （remote_terminal_forwards.go）。
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/forwards", handlers.StartRunTargetForward)
	engine.DELETE("/api/v1/engines/:runTarget/terminal/sessions/:id/forwards/:forwardId", handlers.StopRunTargetForward)
	// 開き直すのは実行先の設定に保存した転送である。実行先で待ち受けるので、このマシンの中継は無い。
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/forwards/:forwardId/retry", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/restore", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/restore", handlers.ForwardTerminal)
	engine.DELETE("/api/v1/engines/:runTarget/terminal/restore", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/stream", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/reconnect", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/reconnect/stop", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/host-key", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/password-save", handlers.ForwardTerminal)
	engine.PUT("/api/v1/engines/:runTarget/terminal/sessions/:id/title", handlers.ForwardTerminal)
	engine.PUT("/api/v1/engines/:runTarget/terminal/sessions/:id/workspace", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/sessions/:id/directory", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/sessions/:id/program-statuses", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/sessions/:id/conversation", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/sessions/:id/conversation/id", handlers.ForwardTerminal)
	engine.DELETE("/api/v1/engines/:runTarget/terminal/sessions/:id", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/close", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/sessions/:id/undo-close", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:runTarget/terminal/workspaces", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:runTarget/terminal/workspaces", handlers.ForwardTerminal)
	engine.PATCH("/api/v1/engines/:runTarget/terminal/workspaces/:id", handlers.ForwardTerminal)
	engine.DELETE("/api/v1/engines/:runTarget/terminal/workspaces/:id", handlers.ForwardTerminal)
	engine.PUT("/api/v1/engines/:runTarget/terminal/workspaces/:id/position", handlers.ForwardTerminal)
	registerForwardedRoutes(engine, handlers)
	engine.GET(remoteEngineStreamRoute, handlers.ForwardStream)
}

// remoteEngineStreamRoute は、実行先のエンジンのターミナルの入出力の WebSocket である。
// /api/ の外にあるが、Security がこのマシンのセッションと Vault のロックの解除を求める。
const remoteEngineStreamRoute = "/engines/:runTarget/terminal/stream"

func (h RemoteEngineHandlers) engineList() (api.RemoteEngineList, error) {
	added, err := h.Engines.Engines()
	if err != nil {
		return api.RemoteEngineList{}, err
	}
	engines := make([]api.RemoteEngine, 0, len(added))
	for _, engine := range added {
		listed := api.RemoteEngine{Id: engine.ID, Alias: engine.Alias, Connected: h.Engines.Connected(engine.ID)}
		if engine.ScreenPreset != "" {
			listed.ScreenPreset = &engine.ScreenPreset
		}
		engines = append(engines, listed)
	}
	return api.RemoteEngineList{Engines: engines}, nil
}

// runTargetParam は、パスの :runTarget にある実行先の ID（remoteengine.RunTarget）を返す。ID に使えない文字なら false を返す。
func runTargetParam(c *echo.Context) (string, bool) {
	runTarget := c.Param("runTarget")
	return runTarget, validate.Alias(runTarget) == nil
}

func (h RemoteEngineHandlers) List(c *echo.Context) error {
	list, err := h.engineList()
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusOK, list)
}

// Add は、接続先のエンジンを実行先に足す。接続でき、同じバージョンのエンジンが動いている
// ことを確かめてから足す。
func (h RemoteEngineHandlers) Add(c *echo.Context) error {
	var request api.AddRemoteEngineRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if err := validate.Alias(request.Alias); err != nil {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	added, err := h.Engines.AddEngine(c.Request().Context(), request.Alias)
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	// 足すときに接続して確かめたので、接続している。
	return c.JSON(http.StatusCreated, api.RemoteEngine{Id: added.ID, Alias: added.Alias, Connected: true})
}

// Remove は、実行先からエンジンを外す。接続先のエンジンとそのターミナルは止めない。
func (h RemoteEngineHandlers) Remove(c *echo.Context) error {
	runTarget, ok := runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	if err := h.Engines.RemoveEngine(runTarget); err != nil {
		return remoteEngineProblem(c, err)
	}
	h.forwards.keepOnly(runTarget, nil, nil)
	list, err := h.engineList()
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusOK, list)
}

// ChooseScreenPreset は、runTarget で、このマシンの画面が読むプリセットを選ぶ。接続先には何も送らない。
func (h RemoteEngineHandlers) ChooseScreenPreset(c *echo.Context) error {
	runTarget, ok := runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	var request api.ChooseRemoteEngineScreenPresetRequest
	if err := decodeJSON(c, &request); err != nil || !validate.PresetID(request.PresetId) {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if err := h.Engines.ChooseScreenPreset(runTarget, request.PresetId); err != nil {
		return remoteEngineProblem(c, err)
	}
	list, err := h.engineList()
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusOK, list)
}

func (h RemoteEngineHandlers) Status(c *echo.Context) error {
	runTarget, ok := runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	status, err := h.Engines.EngineStatus(c.Request().Context(), runTarget)
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.RemoteEngineStatus{
		Version: status.Version, Vault: status.Vault, Unlocked: status.Unlocked,
		Passwordless: status.Passwordless, Sessions: status.Sessions,
	})
}

// Control は、実行先のエンジンを止める・起動し直す・更新する操作を始める。どれも接続先の
// ターミナルをすべて止めるので、画面が尋ねてから送る。操作の経過と出力は ActionLog で読む。
func (h RemoteEngineHandlers) Control(c *echo.Context) error {
	runTarget, ok := runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	var request api.RemoteEngineActionRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	generation, err := h.Engines.StartAction(c.Request().Context(), runTarget, remoteengine.EngineAction(request.Action))
	switch {
	case errors.Is(err, remoteengine.ErrUnknownAction):
		return problem(c, http.StatusBadRequest, "invalid_request")
	case errors.Is(err, remoteengine.ErrActionRunning):
		return problem(c, http.StatusConflict, "remote_engine_action_running")
	case err != nil:
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusAccepted, api.RemoteEngineActionStarted{Generation: generation})
}

// ActionLog は、実行先のエンジンへの最後の操作の経過と、接続先の sshc が書いたものを
// cursor から返す。cursor と limit の決まりはターミナルの Control と同じである。
func (h RemoteEngineHandlers) ActionLog(c *echo.Context) error {
	runTarget, ok := runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	cursor, limit, ok := terminalControlRange(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "invalid_terminal_cursor")
	}
	log, err := h.Engines.ActionLog(runTarget, cursor, limit)
	switch {
	case errors.Is(err, remoteengine.ErrNoAction):
		return problem(c, http.StatusNotFound, "remote_engine_no_action")
	case errors.Is(err, remoteengine.ErrActionCursorAhead):
		return problem(c, http.StatusConflict, "terminal_cursor_ahead")
	case err != nil:
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.RemoteEngineActionLog{
		Generation: log.Generation, Action: api.RemoteEngineAction(log.Action),
		Done: log.Done, Succeeded: log.Succeeded, Problem: actionFailureCode(log.Failure),
		Cursor: api.TerminalControlCursor{
			Requested: cursor, Start: log.Read.Start, Next: log.Read.Next,
			End: log.Read.End, Truncated: log.Read.Truncated,
		},
		Output: log.Output,
	})
}

// actionFailureCode は、操作が終了コード以外で終わった理由を、同じ失敗を要求が返すときの
// code にする。理由が無ければ nil である。
func actionFailureCode(failure error) *string {
	if failure == nil {
		return nil
	}
	_, payload, _ := remoteEngineFailure(failure)
	return &payload.Code
}

// UnlockVault は、実行先のエンジンの Vault のロックを解除する。パスワードは接続先へ
// 渡すだけで、このマシンには残さない。
func (h RemoteEngineHandlers) UnlockVault(c *echo.Context) error {
	runTarget, ok := runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	var request api.PassphraseRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if err := h.Engines.UnlockVault(c.Request().Context(), runTarget, request.Passphrase); err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.NoContent(http.StatusNoContent)
}

// ForwardTerminal は、実行先のエンジンのターミナルの操作を取り次ぐ。このマシンの
// セッションと CSRF は、ここへ届く前にこのマシンの規則で確かめてある。
func (h RemoteEngineHandlers) ForwardTerminal(c *echo.Context) error {
	runTarget, ok := runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	remotePath := thisMachinesPath(c.Request().URL.Path)
	if h.forwards.has(runTarget) {
		return h.forwardWithLocalListens(c, runTarget, remotePath)
	}
	if err := h.Engines.ForwardAPI(c.Response(), c.Request(), runTarget, remotePath); err != nil {
		return remoteEngineProblem(c, err)
	}
	return nil
}

// ForwardStream は、実行先のエンジンのターミナルの入出力を取り次ぐ。このマシンの
// /terminal/stream と同じく、Origin の完全一致を求める。このマシンのセッションと Vault の
// ロックの解除は Security が確かめ終えている。ターミナルへの認可は、接続先のエンジンが
// 発行した使い捨てのチケットで、接続先が確かめる。
func (h RemoteEngineHandlers) ForwardStream(c *echo.Context) error {
	request := c.Request()
	if request.Header.Get(echo.HeaderOrigin) != h.ExpectedOrigin {
		return c.NoContent(http.StatusForbidden)
	}
	if site := request.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" {
		return c.NoContent(http.StatusForbidden)
	}
	runTarget, ok := runTargetParam(c)
	if !ok {
		return c.NoContent(http.StatusForbidden)
	}
	if err := h.Engines.ForwardTerminalStream(c.Response(), request, runTarget); err != nil {
		return remoteEngineProblem(c, err)
	}
	return nil
}
