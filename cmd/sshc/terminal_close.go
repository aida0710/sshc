package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"

	"sshc/internal/api"
)

var terminalCloseOptions = commandOptions{command: "terminal close", options: []commandOption{
	switchOption("--allow-undo"), jsonOption,
}}

func readTerminalClose(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalCloseOptions.parseWithoutPositionals(args)
	if err != nil {
		return err
	}
	parsed.AllowUndo, parsed.JSON = arguments.has("--allow-undo"), arguments.has("--json")
	return nil
}

// closedTerminal は、閉じたセッションである。
type closedTerminal struct {
	Closed bool   `json:"closed"`
	ID     string `json:"id"`
	// UndoSeconds は、取り消せる残りの秒数である。取り消せないときは省く。
	UndoSeconds int `json:"undoSeconds,omitempty"`
}

func (closed closedTerminal) writeHuman(stdout io.Writer) {
	fmt.Fprintf(stdout, "closed  %s\n", closed.ID)
	if closed.UndoSeconds > 0 {
		fmt.Fprintf(stdout, "Run sshc terminal undo-close %s within %d seconds to reopen it.\n", closed.ID, closed.UndoSeconds)
	}
}

// closeTerminalSession は、セッションを閉じる。allowUndo なら、画面で閉じたときと同じく、設定の「元に戻せる時間」
// のあいだ、プロセスを止めずに持つ。
func closeTerminalSession(ctx context.Context, engine *engineAPI, id string, allowUndo bool) (closedTerminal, error) {
	method, path := http.MethodDelete, terminalSessionPath(id)
	if allowUndo {
		method, path = http.MethodPost, path+"/close"
	}
	var updated api.TerminalSessionList
	if err := engine.sendJSON(ctx, method, path, nil, &updated); err != nil {
		return closedTerminal{}, err
	}
	closed := closedTerminal{ID: id, Closed: true}
	for _, undoable := range undoableTerminals(updated) {
		if undoable.Id == id {
			closed.UndoSeconds = undoable.UndoSeconds
		}
	}
	return closed, nil
}

// undoableTerminals は、閉じたセッションのうち、まだ取り消せるものを返す。
func undoableTerminals(listed api.TerminalSessionList) []api.TerminalClosedSession {
	if listed.Closed == nil {
		return nil
	}
	return *listed.Closed
}

// undoTerminalClose は、閉じたセッションのうち、まだ取り消せるものを一覧に戻す。
func undoTerminalClose(ctx context.Context, engine *engineAPI, called terminalInvocation) (api.TerminalSession, error) {
	listed, err := terminalSessions(ctx, engine)
	if err != nil {
		return api.TerminalSession{}, err
	}
	var undoable []string
	for _, closed := range undoableTerminals(listed) {
		undoable = append(undoable, closed.Id)
	}
	id, err := called.findSessionID(undoable, called.Selector)
	if errors.Is(err, errTerminalSessionNotFound) {
		err = errTerminalCloseNotUndoable
	}
	if err != nil {
		return api.TerminalSession{}, err
	}
	return changeTerminalSession(ctx, engine, id, terminalSessionChange{method: http.MethodPost, path: "/undo-close"})
}
