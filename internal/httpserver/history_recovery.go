package httpserver

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/application"
	"sshc/internal/storagefailure"
)

// PendingRecovery は、中断した変更を完了・取り消し・破棄できるかと、ファイルごとのいまの状態を返す。Historyが、
// 取り消しと完了のどちらもできない変更にだけ破棄を出し、破棄の前の確認に状態を並べるために読む。
func (h ConfigHandlers) PendingRecovery(c *echo.Context) error {
	identifier := c.Param("id")
	if err := validateIdentifier(identifier); err != nil {
		return serviceProblem(c, err)
	}
	recovery, err := h.Service.PendingRecovery(identifier)
	if err != nil {
		return serviceProblem(c, err)
	}
	return c.JSON(http.StatusOK, describePendingRecovery(recovery))
}

func describePendingRecovery(view application.PendingRecoveryView) api.PendingRecovery {
	described := api.PendingRecovery{
		Id: view.ID, CanComplete: view.CanComplete, CanRollback: view.CanRollback, CanDiscard: view.CanDiscard,
		Files: make([]api.PendingFileState, 0, len(view.Files)),
	}
	for _, file := range view.Files {
		state := api.PendingFileState{Path: file.Path, Action: file.Action, State: file.State}
		if file.Target != "" {
			state.Target = &file.Target
		}
		described.Files = append(described.Files, state)
	}
	return described
}

// recoveryProblem は、中断した変更を片付けられなかった err に答える。
//
// 権限や空き容量のように、OS が断った理由を直せばもう一度片付けられるものは、内部の失敗（internal_error）と別の code に
// する。画面は internal_error のときだけ、元に戻せない破棄を出す。
func recoveryProblem(c *echo.Context, err error) error {
	if storagefailure.ReasonOf(err) == storagefailure.Unknown {
		return serviceProblem(c, err)
	}
	return unexpectedReply(c, recoveryStorageAnswer.replyTo(err), err)
}

func (h ConfigHandlers) DiscardPending(c *echo.Context) error {
	var request api.DiscardPendingRequest
	if err := decodeJSON(c, &request); err != nil {
		return serviceProblem(c, err)
	}
	if err := validateIdentifier(request.TransactionId); err != nil {
		return serviceProblem(c, err)
	}
	if err := h.Service.DiscardPending(request.TransactionId); err != nil {
		return recoveryProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.RecoverResponse{Status: "ok"})
}
