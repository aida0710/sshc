package httpserver

import (
	"errors"
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/remotesync"
	"sshc/internal/secret"
)

// SetDirection は、このマシンの同期の方向だけを変える。
//
// 同期先、認証情報、鍵は保存してあるものを使い続けるので、設定の画面のように入れ直させない。
// 最後に同期した世代の記録も保ち、次の同期はそれと比べて続ける。
func (h SyncHandlers) SetDirection(c *echo.Context) error {
	h.restore()
	var request api.SyncDirectionRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	direction, ok := remotesync.ParseDirection(string(request.Direction))
	if !ok {
		return problem(c, http.StatusBadRequest, "unknown_sync_direction")
	}
	if h.Vault == nil {
		return problem(c, http.StatusConflict, "vault_locked")
	}
	err := h.Service.SetDirection(direction, func() error {
		if err := h.Vault.SetSyncDirection(string(direction)); errors.Is(err, secret.ErrSyncNotConfigured) {
			return remotesync.ErrNotConfigured
		} else {
			return err
		}
	})
	if err != nil {
		if vaultUnavailable(err) {
			return problem(c, http.StatusConflict, "vault_locked")
		}
		return syncProblem(c, err)
	}
	// 送信のみで止まっていた自動同期は、方向を変えると進めるようになる。覚えている止まった理由を捨てる。
	if h.Auto != nil {
		h.Auto.ResetRemoteCache()
	}
	return h.status(c)
}
