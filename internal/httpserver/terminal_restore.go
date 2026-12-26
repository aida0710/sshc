package httpserver

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/terminal"
	"sshc/internal/terminalopen"
)

func registerTerminalRestoreRoutes(engine *echo.Echo, handlers TerminalHandlers) {
	engine.GET("/api/v1/terminal/restore", handlers.RestoreOffer)
	engine.POST("/api/v1/terminal/restore", handlers.Restore)
	engine.DELETE("/api/v1/terminal/restore", handlers.DeclineRestore)
}

// RestoreOffer returns the sessions the previous engine left open. The screen
// asks the user whether to open them again.
func (h TerminalHandlers) RestoreOffer(c *echo.Context) error {
	offer := h.RestoreOffers.Offer()
	restartPrograms := h.restartsPrograms()
	sessions := make([]api.TerminalRestoreSession, 0, len(offer))
	for _, session := range offer {
		described := api.TerminalRestoreSession{
			Kind: api.TerminalRestoreSessionKind(session.Kind), WorkspaceId: session.Workspace,
		}
		if session.Alias != "" {
			described.Alias = &session.Alias
		}
		if session.PinnedTitle != "" {
			described.PinnedTitle = &session.PinnedTitle
		}
		if session.WorkingDirectory != "" {
			shown := session.ShownDirectory()
			described.WorkingDirectory = &shown
		}
		if program := terminal.ResumableProgramName(session.ResumeProgram); restartPrograms && session.RestartsProgram() && program != "" {
			described.Program = &program
		}
		sessions = append(sessions, described)
	}
	return c.JSON(http.StatusOK, api.TerminalRestoreOffer{Sessions: sessions})
}

// Restore ends the offer and opens its sessions in their saved order. One that
// cannot be opened is counted and skipped, so the rest still open.
func (h TerminalHandlers) Restore(c *echo.Context) error {
	var request api.TerminalRestoreRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	offer, err := h.RestoreOffers.Take()
	if err != nil {
		return unexpectedProblem(c, "terminal_restore_failed", err)
	}
	options := terminalopen.ReopenOptions{RestartProgram: request.StartPrograms && h.restartsPrograms()}
	result := api.TerminalRestoreResult{}
	for _, saved := range offer {
		if _, err := h.opener().Reopen(c.Request().Context(), saved, options); err != nil {
			result.Failed++
			continue
		}
		result.Opened++
	}
	// 申し出が無くても呼べるので、答えたときだけ書く。
	if len(offer) > 0 {
		c.Logger().Info("terminals of the previous engine were reopened", "opened", result.Opened, "failed", result.Failed)
	}
	return c.JSON(http.StatusOK, result)
}

// restartsPrograms は、開き直すときにプログラムの起動し直しを選ばせるかである。
func (h TerminalHandlers) restartsPrograms() bool {
	return h.RestartPrograms != nil && h.RestartPrograms()
}

// DeclineRestore ends the offer without opening anything.
func (h TerminalHandlers) DeclineRestore(c *echo.Context) error {
	offered := len(h.RestoreOffers.Offer())
	if err := h.RestoreOffers.Decline(); err != nil {
		return unexpectedProblem(c, "terminal_restore_failed", err)
	}
	if offered > 0 {
		c.Logger().Info("reopening the terminals of the previous engine was declined", "terminals", offered)
	}
	return c.NoContent(http.StatusNoContent)
}
