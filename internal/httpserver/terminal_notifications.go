package httpserver

import (
	"errors"
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/terminal"
)

// SetNotifications は、セッションの通知の扱い（ミュートと、手で付ける未読の印）を変え、一覧を返す。送られなかった
// 項目は変えない。どちらも送られない要求は、何も変えない要求なので断る。
func (h TerminalHandlers) SetNotifications(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	var request api.SetTerminalSessionNotificationsRequest
	if err := decodeJSON(c, &request); err != nil || request.Muted == nil && request.Unread == nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if err := h.applyNotifications(id, request); err != nil {
		if errors.Is(err, terminal.ErrNotFound) {
			return problem(c, http.StatusNotFound, "terminal_session_not_found")
		}
		return unexpectedProblem(c, "terminal_notifications_failed", err)
	}
	return c.JSON(http.StatusOK, h.list())
}

func (h TerminalHandlers) applyNotifications(id string, request api.SetTerminalSessionNotificationsRequest) error {
	if request.Muted != nil {
		if err := h.Registry.SetMuted(id, *request.Muted); err != nil {
			return err
		}
	}
	if request.Unread != nil {
		return h.Registry.SetMarkedUnread(id, *request.Unread)
	}
	return nil
}
