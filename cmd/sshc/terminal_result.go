package main

import (
	"fmt"
	"io"
	"sort"

	"sshc/internal/api"
)

// terminalHumanResult は、人向けの表を自分で書く結果である。
type terminalHumanResult interface{ writeHuman(stdout io.Writer) }

func writeTerminalResult(environment commandEnvironment, called terminalInvocation, result any) {
	stdout, stderr := environment.stdout, environment.stderr
	switch value := result.(type) {
	case terminalHumanResult:
		value.writeHuman(stdout)
	case terminalControlWire:
		if called.Action == terminalRead {
			if value.Cursor.Truncated {
				fmt.Fprintf(stderr, "sshc: scrollback before cursor %d is no longer retained; continuing at %d\n",
					value.Cursor.Requested, value.Cursor.Start)
			}
			fmt.Fprint(stdout, value.Output)
			return
		}
		writeTerminalDetails(stdout, value)
	case api.TerminalSession:
		fmt.Fprintf(stdout, "%s  %s  %s\n", value.Id, value.State, safeTerminalCell(value.Title))
	case api.TerminalCommandResult:
		fmt.Fprintf(stdout, "delivered  %s  %s\n", value.SessionId, safeTerminalCell(value.Title))
	}
}

func writeTerminalDetails(stdout io.Writer, control terminalControlWire) {
	session := control.Session
	fmt.Fprintf(stdout, "id          %s\nkind        %s\ntitle       %s\nstate       %s\nworkspace   %s\ndirectory   %s\ngeneration  %d\ncursor      %d\n",
		session.Id, session.Kind, safeTerminalCell(session.Title), control.State, safeTerminalCell(session.WorkspaceId),
		safeTerminalCell(optionalString(session.WorkingDirectory)), control.Generation, control.Cursor.End)
	for _, forward := range terminalForwards(session) {
		fmt.Fprintf(stdout, "forward     %s\n", terminalForwardLine(forward))
	}
}

func (listing terminalSessionListing) writeHuman(stdout io.Writer) {
	sessions := append([]api.TerminalSession(nil), listing.Sessions...)
	sort.SliceStable(sessions, func(i, j int) bool { return sessions[i].StartedAt < sessions[j].StartedAt })
	for _, session := range sessions {
		fmt.Fprintf(stdout, "%s  %-17s %-5s  %-10s  %s  %s\n", session.Id, session.State, session.Kind,
			safeTerminalCell(workspaceNameByID(listing.workspaces, session.WorkspaceId)), safeTerminalCell(session.Title),
			safeTerminalCell(optionalString(session.Alias)))
	}
	// 閉じたセッションの ID は、画面には出ない。undo-close に渡せるよう、取り消せるあいだは一覧の後ろに出す。
	for _, closed := range undoableTerminals(listing.TerminalSessionList) {
		fmt.Fprintf(stdout, "%s  %-17s %-5s  %-10s  %s  undo-close within %ds\n", closed.Id, "closed", "-", "-",
			safeTerminalCell(closed.Title), closed.UndoSeconds)
	}
}
