package httpserver

import (
	"context"
	"net/http"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/terminal"
)

// waitingProgramsHold は、変わらない一覧の答えを待たせる上限である。長いほど通信が減るが、呼び出し側（スマートフォンの
// sshc エンジン）が答えを待つ上限（remoteengine の slowForwardedAnswerLimit、3 分）より短くする。途中の NAT が、何も
// 流れない接続として捨てないようにする意味もある。
const waitingProgramsHold = 2 * time.Minute

// WaitingPrograms は、ユーザーを待っているプログラムの一覧を返す。after が今の revision と同じなら、変わるまで
// （長くて waitingProgramsHold まで）答えを待たせる。待たせているあいだに Vault がロックされるか、サインインの
// セッションが失効したら、一覧を返さずに断る。
func (h TerminalHandlers) WaitingPrograms(c *echo.Context) error {
	whileUnlocked, release, unlocked := h.WatchLock.untilLocked(c.Request().Context())
	if !unlocked {
		return problem(c, http.StatusConflict, "vault_locked")
	}
	defer release()
	whileSignedIn, releaseSession, signedIn := h.WatchSession.untilRevoked(whileUnlocked, sessionOf(c))
	if !signedIn {
		return problem(c, http.StatusUnauthorized, "invalid_session")
	}
	defer releaseSession()
	held, stopHolding := context.WithTimeout(whileSignedIn, waitingProgramsHold)
	defer stopHolding()
	waiting := h.Registry.WaitingProgramsAfter(held, c.QueryParam("after"))
	switch {
	case c.Request().Context().Err() != nil:
		return problem(c, http.StatusServiceUnavailable, "server_stopping")
	case !h.WatchLock.unlocked() || whileUnlocked.Err() != nil:
		return problem(c, http.StatusConflict, "vault_locked")
	case whileSignedIn.Err() != nil:
		return problem(c, http.StatusUnauthorized, "invalid_session")
	}
	return c.JSON(http.StatusOK, describeWaitingPrograms(waiting))
}

func describeWaitingPrograms(waiting terminal.WaitingPrograms) api.TerminalWaitingPrograms {
	programs := make([]api.TerminalWaitingProgram, 0, len(waiting.Programs))
	for _, program := range waiting.Programs {
		described := api.TerminalWaitingProgram{
			SessionId: program.SessionID, SessionTitle: program.SessionTitle, Status: *describeProgramStatus(*program.Status),
		}
		if program.SessionAlias != "" {
			described.SessionAlias = stringPointer(program.SessionAlias)
		}
		programs = append(programs, described)
	}
	return api.TerminalWaitingPrograms{Revision: waiting.Revision, Programs: programs}
}
