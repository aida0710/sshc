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
	Engines() ([]string, error)
	// ScreenPresets は、実行先の alias から、その実行先で画面が読むプリセットの ID を引く。
	ScreenPresets() (map[string]string, error)
	ChooseScreenPreset(alias, presetID string) error
	// CurrentName は、前の接続名を指した要求の実行先の、今の接続名を返す。
	CurrentName(alias string) string
	// FormerNames は、実行先 alias の前の接続名を、古い順に返す。
	FormerNames(alias string) []string
	// WhenRenamed は、接続先の接続名が変わるたびに呼ぶ処理を足す。
	WhenRenamed(action func(from, to string))
	// Connected は、alias の実行先へ今接続しているかを、接続を始めずに答える。
	Connected(alias string) bool
	AddEngine(ctx context.Context, alias string) error
	RemoveEngine(alias string) error
	EngineStatus(ctx context.Context, alias string) (remoteengine.Status, error)
	StartAction(ctx context.Context, alias string, action remoteengine.EngineAction) (uint64, error)
	ActionLog(alias string, cursor uint64, limit int) (remoteengine.ActionLogRead, error)
	UnlockVault(ctx context.Context, alias, passphrase string) error
	ForwardAPI(w http.ResponseWriter, r *http.Request, alias, remotePath string) error
	// ForwardSlowAPI は、接続先がよそのマシンを待ってから答える操作を、長い上限で取り次ぐ。
	ForwardSlowAPI(w http.ResponseWriter, r *http.Request, alias, remotePath string) error
	// ForwardFileAPI は、ファイルの中身を運ぶ操作を、要求と答えの本文を流して取り次ぐ。
	ForwardFileAPI(w http.ResponseWriter, r *http.Request, alias, remotePath string) error
	// ForwardMediaAPI は、トークン無しで読めるメディアを取り次ぎ、音声か動画の答えだけを渡す。
	ForwardMediaAPI(w http.ResponseWriter, r *http.Request, alias, remotePath string) error
	// DialRunTargetLoopback は、実行先の 127.0.0.1:port へ、取り次ぎの SSH の接続の上で TCP を開く。
	DialRunTargetLoopback(ctx context.Context, alias string, port int) (net.Conn, error)
	// CallAPI は、実行先のエンジンのターミナルの API へ要求を送り、答えを溜めて返す。転送を開く要求と、
	// 転送を中継している実行先へのブラウザの要求の取り次ぎに使う。
	CallAPI(ctx context.Context, alias string, call remoteengine.APICall) (remoteengine.APIAnswer, error)
	ForwardTerminalStream(w http.ResponseWriter, r *http.Request, alias string) error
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

// enginesPrefix は、実行先のエンジンの受け口の頭である。:alias のあとのパスは、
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
	handlers.Engines.WhenRenamed(handlers.forwards.rename)
	engine.GET("/api/v1/engines", handlers.List)
	engine.POST("/api/v1/engines", handlers.Add)
	engine.DELETE("/api/v1/engines/:alias", handlers.Remove)
	engine.PUT("/api/v1/engines/:alias/screen-preset", handlers.ChooseScreenPreset)
	engine.GET("/api/v1/engines/:alias/status", handlers.Status)
	engine.POST("/api/v1/engines/:alias/control", handlers.Control)
	engine.GET("/api/v1/engines/:alias/control/log", handlers.ActionLog)
	engine.POST("/api/v1/engines/:alias/vault/unlock", handlers.UnlockVault)
	engine.GET("/api/v1/engines/:alias/terminal/sessions", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/sessions", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/kept-shells", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/shell-profiles", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/machine", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/destinations/:connectionAlias", handlers.ForwardTerminal)
	// クイックコマンドと一括送信。スニペットは実行先のもので、展開（変数・シークレット）と確認のトークンも
	// 実行先のエンジンがする。
	engine.POST("/api/v1/engines/:alias/terminal/commands/preview", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/commands", handlers.ForwardTerminal)
	// 転送は取り次がない。このマシンで待ち受け、実行先のポートへ SSH の接続の上でつなぐ
	// （remote_terminal_forwards.go）。
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/forwards", handlers.StartRunTargetForward)
	engine.DELETE("/api/v1/engines/:alias/terminal/sessions/:id/forwards/:forwardId", handlers.StopRunTargetForward)
	// 開き直すのは実行先の設定に保存した転送である。実行先で待ち受けるので、このマシンの中継は無い。
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/forwards/:forwardId/retry", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/restore", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/restore", handlers.ForwardTerminal)
	engine.DELETE("/api/v1/engines/:alias/terminal/restore", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/stream", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/reconnect", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/reconnect/stop", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/host-key", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/password-save", handlers.ForwardTerminal)
	engine.PUT("/api/v1/engines/:alias/terminal/sessions/:id/title", handlers.ForwardTerminal)
	engine.PUT("/api/v1/engines/:alias/terminal/sessions/:id/workspace", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/sessions/:id/directory", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/sessions/:id/program-statuses", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/sessions/:id/conversation", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/sessions/:id/conversation/id", handlers.ForwardTerminal)
	engine.DELETE("/api/v1/engines/:alias/terminal/sessions/:id", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/close", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/sessions/:id/undo-close", handlers.ForwardTerminal)
	engine.GET("/api/v1/engines/:alias/terminal/workspaces", handlers.ForwardTerminal)
	engine.POST("/api/v1/engines/:alias/terminal/workspaces", handlers.ForwardTerminal)
	engine.PATCH("/api/v1/engines/:alias/terminal/workspaces/:id", handlers.ForwardTerminal)
	engine.DELETE("/api/v1/engines/:alias/terminal/workspaces/:id", handlers.ForwardTerminal)
	engine.PUT("/api/v1/engines/:alias/terminal/workspaces/:id/position", handlers.ForwardTerminal)
	registerForwardedRoutes(engine, handlers)
	engine.GET(remoteEngineStreamRoute, handlers.ForwardStream)
}

// remoteEngineStreamRoute は、実行先のエンジンのターミナルの入出力の WebSocket である。
// /api/ の外にあるが、Security がこのマシンのセッションと Vault のロックの解除を求める。
const remoteEngineStreamRoute = "/engines/:alias/terminal/stream"

func (h RemoteEngineHandlers) engineList() (api.RemoteEngineList, error) {
	aliases, err := h.Engines.Engines()
	if err != nil {
		return api.RemoteEngineList{}, err
	}
	screenPresets, err := h.Engines.ScreenPresets()
	if err != nil {
		return api.RemoteEngineList{}, err
	}
	engines := make([]api.RemoteEngine, 0, len(aliases))
	for _, alias := range aliases {
		listed := api.RemoteEngine{Alias: alias, Connected: h.Engines.Connected(alias)}
		if presetID, chosen := screenPresets[alias]; chosen {
			listed.ScreenPreset = &presetID
		}
		if former := h.Engines.FormerNames(alias); len(former) > 0 {
			listed.FormerAliases = &former
		}
		engines = append(engines, listed)
	}
	return api.RemoteEngineList{Engines: engines}, nil
}

// runTargetParam は、パスの :alias が指す実行先の、今の接続名を返す。接続名が変わったことをまだ知らない画面は、前の
// 接続名で要求を送ってくる。接続名に使えない文字なら false を返す。
func (h RemoteEngineHandlers) runTargetParam(c *echo.Context) (string, bool) {
	alias := c.Param("alias")
	if validate.Alias(alias) != nil {
		return "", false
	}
	return h.Engines.CurrentName(alias), true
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
	if err := h.Engines.AddEngine(c.Request().Context(), request.Alias); err != nil {
		return remoteEngineProblem(c, err)
	}
	// 足すときに接続して確かめたので、接続している。
	return c.JSON(http.StatusCreated, api.RemoteEngine{Alias: request.Alias, Connected: true})
}

// Remove は、実行先からエンジンを外す。接続先のエンジンとそのターミナルは止めない。
func (h RemoteEngineHandlers) Remove(c *echo.Context) error {
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	if err := h.Engines.RemoveEngine(alias); err != nil {
		return remoteEngineProblem(c, err)
	}
	h.forwards.keepOnly(alias, nil, nil)
	list, err := h.engineList()
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusOK, list)
}

// ChooseScreenPreset は、alias の実行先で、このマシンの画面が読むプリセットを選ぶ。接続先には何も送らない。
func (h RemoteEngineHandlers) ChooseScreenPreset(c *echo.Context) error {
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	var request api.ChooseRemoteEngineScreenPresetRequest
	if err := decodeJSON(c, &request); err != nil || !validate.PresetID(request.PresetId) {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if err := h.Engines.ChooseScreenPreset(alias, request.PresetId); err != nil {
		return remoteEngineProblem(c, err)
	}
	list, err := h.engineList()
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusOK, list)
}

func (h RemoteEngineHandlers) Status(c *echo.Context) error {
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	status, err := h.Engines.EngineStatus(c.Request().Context(), alias)
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.RemoteEngineStatus{
		Alias: alias, Version: status.Version, Vault: status.Vault, Unlocked: status.Unlocked,
		Passwordless: status.Passwordless, Sessions: status.Sessions,
	})
}

// Control は、実行先のエンジンを止める・起動し直す・更新する操作を始める。どれも接続先の
// ターミナルをすべて止めるので、画面が尋ねてから送る。操作の経過と出力は ActionLog で読む。
func (h RemoteEngineHandlers) Control(c *echo.Context) error {
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	var request api.RemoteEngineActionRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	generation, err := h.Engines.StartAction(c.Request().Context(), alias, remoteengine.EngineAction(request.Action))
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
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	cursor, limit, ok := terminalControlRange(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "invalid_terminal_cursor")
	}
	log, err := h.Engines.ActionLog(alias, cursor, limit)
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
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	var request api.PassphraseRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if err := h.Engines.UnlockVault(c.Request().Context(), alias, request.Passphrase); err != nil {
		return remoteEngineProblem(c, err)
	}
	return c.NoContent(http.StatusNoContent)
}

// ForwardTerminal は、実行先のエンジンのターミナルの操作を取り次ぐ。このマシンの
// セッションと CSRF は、ここへ届く前にこのマシンの規則で確かめてある。
func (h RemoteEngineHandlers) ForwardTerminal(c *echo.Context) error {
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	remotePath := thisMachinesPath(c.Request().URL.Path)
	if h.forwards.has(alias) {
		return h.forwardWithLocalListens(c, alias, remotePath)
	}
	if err := h.Engines.ForwardAPI(c.Response(), c.Request(), alias, remotePath); err != nil {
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
	alias, ok := h.runTargetParam(c)
	if !ok {
		return c.NoContent(http.StatusForbidden)
	}
	if err := h.Engines.ForwardTerminalStream(c.Response(), request, alias); err != nil {
		return remoteEngineProblem(c, err)
	}
	return nil
}
