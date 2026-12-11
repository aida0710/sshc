package httpserver

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
)

// ConversationID は、セッションの前面の Claude Code の会話の番号（Claude Code の言うセッション ID）を返す。画面は、
// 行に載せたときのカードからコピーできるよう、カードを出そうとしているあいだだけこれを読む。セッションの一覧の
// 答えに入れないのは、互換の番号が同じ前のバージョンの画面が、知らない項目のある答えを断るためである。
func (h TerminalHandlers) ConversationID(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	session, ok := h.Registry.Lookup(id)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	conversation := session.ProgramConversation()
	if conversation == "" {
		return problem(c, http.StatusConflict, "terminal_conversation_unavailable")
	}
	return c.JSON(http.StatusOK, api.TerminalConversationID{Id: conversation})
}
