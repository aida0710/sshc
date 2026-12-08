package httpserver

import (
	"errors"
	"net/http"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/terminal"
)

// CloseWithUndo は、画面で閉じたセッションを一覧から外す。プロセスは、プリセットの取り消せる時間のあいだ
// エンジンが持っておき、過ぎたら止める（terminal.Registry.CloseWithUndo）。時間がオフならすぐ止める。
// CLI の sshc terminal close は、取り消しの無い DELETE を使う。
func (h TerminalHandlers) CloseWithUndo(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	err := h.Registry.CloseWithUndo(id)
	switch {
	case errors.Is(err, terminal.ErrNotFound):
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	case errors.Is(err, terminal.ErrShuttingDown):
		return problem(c, http.StatusServiceUnavailable, "terminal_shutting_down")
	case err != nil:
		return unexpectedProblem(c, "terminal_close_failed", err)
	}
	// 使われなかったチケットを、もう一覧に無いセッションに向けたまま残さない。戻したときは新しく出す。
	h.Tickets.Forget(id)
	return c.JSON(http.StatusOK, h.list())
}

// UndoClose は、閉じたセッションを一覧の元の位置に戻す。
func (h TerminalHandlers) UndoClose(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_close_not_undoable")
	}
	err := h.Registry.UndoClose(id)
	switch {
	case errors.Is(err, terminal.ErrNothingToUndo):
		return problem(c, http.StatusNotFound, "terminal_close_not_undoable")
	case errors.Is(err, terminal.ErrSessionLimit):
		return problem(c, http.StatusConflict, "terminal_session_limit")
	case errors.Is(err, terminal.ErrShuttingDown):
		return problem(c, http.StatusServiceUnavailable, "terminal_shutting_down")
	case err != nil:
		return unexpectedProblem(c, "terminal_undo_close_failed", err)
	}
	return c.JSON(http.StatusOK, h.list())
}

// describeClosedSessions は、取り消せる閉じたセッションを API の形にする。残りは秒に切り上げる。0 秒と
// 言ったものは、もう戻せないように見えるためである。
func describeClosedSessions(views []terminal.ClosedView) []api.TerminalClosedSession {
	closed := make([]api.TerminalClosedSession, 0, len(views))
	for _, view := range views {
		seconds := int((view.Remaining + time.Second - 1) / time.Second)
		closed = append(closed, api.TerminalClosedSession{Id: view.ID, Title: view.Title, UndoSeconds: seconds})
	}
	return closed
}
