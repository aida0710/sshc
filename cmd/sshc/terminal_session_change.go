package main

import (
	"context"
	"net/url"

	"sshc/internal/api"
)

// terminalSessionChange は、セッション 1 つを変える要求である。
type terminalSessionChange struct {
	method string
	// path は、セッションのパスの後ろに付ける部分である。
	path string
	body any
}

func terminalSessionPath(id string) string {
	return "/api/v1/terminal/sessions/" + url.PathEscape(id)
}

// changeTerminalSession は、セッションを変え、engine が返した新しい一覧から、そのセッションを取り出す。
func changeTerminalSession(
	ctx context.Context, engine *engineAPI, id string, change terminalSessionChange,
) (api.TerminalSession, error) {
	var updated api.TerminalSessionList
	if err := engine.sendJSON(ctx, change.method, terminalSessionPath(id)+change.path, change.body, &updated); err != nil {
		return api.TerminalSession{}, err
	}
	for _, session := range updated.Sessions {
		if session.Id == id {
			return session, nil
		}
	}
	return api.TerminalSession{}, errEngineInvalidResponse
}
