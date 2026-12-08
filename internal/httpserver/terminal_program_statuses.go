package httpserver

import (
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
)

// ProgramStatuses は、セッションが持つ OSC 7501 の記録のすべてを返す。セッションの一覧はいちばん急ぎの1つしか
// 持たないので、画面は、行に載せたときのカードにプログラムの子（サブエージェントなど）を出すために、カードを
// 出そうとしているあいだだけこれを読む。
func (h TerminalHandlers) ProgramStatuses(c *echo.Context) error {
	id, ok := sessionIDParam(c)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	session, ok := h.Registry.Lookup(id)
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	records := session.ProgramStatusRecords()
	described := api.TerminalProgramStatusRecordList{Records: make([]api.TerminalProgramStatusRecord, 0, len(records))}
	for _, record := range records {
		described.Records = append(described.Records, api.TerminalProgramStatusRecord{Id: record.ID, Status: *describeProgramStatus(record.Status)})
	}
	return c.JSON(http.StatusOK, described)
}
