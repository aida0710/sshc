package httpserver

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
)

// KeptShells は、エンジンが起動し直しても残るローカルのシェルを返す。更新と再起動の確認が、終わるセッションから除く。
//
// セッションの一覧（List）の項目にはしない。項目を足すと、一覧の答えを確かめる古い相手と通じなくなる
// （remoteengine.Compatibility）。この操作を持たない相手は 404 を返すだけで、読む側は、残るものは無いとみなす。
func (h TerminalHandlers) KeptShells(c *echo.Context) error {
	ids := h.Registry.KeptShellIDs()
	if ids == nil {
		ids = []string{}
	}
	return c.JSON(http.StatusOK, api.TerminalKeptShells{SessionIds: ids})
}
