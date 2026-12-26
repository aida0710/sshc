package main

import (
	"context"
	"fmt"
	"io"

	"sshc/internal/api"
)

// waitingPrograms は、ユーザーの答えを待っているプログラムの一覧である。
type waitingPrograms struct{ api.TerminalWaitingPrograms }

func (waiting waitingPrograms) writeHuman(stdout io.Writer) {
	for _, program := range waiting.Programs {
		fmt.Fprintf(stdout, "%s  %s  %s\n", program.SessionId, terminalProgramLine(program.Status), safeTerminalCell(program.SessionTitle))
	}
}

func listWaitingPrograms(ctx context.Context, engine *engineAPI) (waitingPrograms, error) {
	var waiting waitingPrograms
	err := engine.getJSON(ctx, "/api/v1/terminal/waiting-programs", &waiting)
	return waiting, err
}

// terminalPrograms は、セッションの中のプログラムが報告した状態の一覧である。
type terminalPrograms struct {
	api.TerminalProgramStatusRecordList
}

func (programs terminalPrograms) writeHuman(stdout io.Writer) {
	for _, record := range programs.Records {
		fmt.Fprintf(stdout, "%s  %s\n", safeTerminalCell(dash(record.Id)), terminalProgramLine(record.Status))
	}
}

func listTerminalPrograms(ctx context.Context, engine *engineAPI, sessionID string) (terminalPrograms, error) {
	var programs terminalPrograms
	err := engine.getJSON(ctx, terminalSessionPath(sessionID)+"/program-statuses", &programs)
	return programs, err
}

// terminalProgramLine は、プログラムの状態を「状態  プログラム  文」の形にする。
func terminalProgramLine(status api.TerminalProgramStatus) string {
	state := string(status.State)
	if status.Kind != nil {
		state += "/" + string(*status.Kind)
	}
	if status.Progress != nil {
		state += fmt.Sprintf(" %d%%", *status.Progress)
	}
	message := status.Message
	if message == nil {
		message = status.Title
	}
	return fmt.Sprintf("%s  %s  %s", safeTerminalCell(state), safeTerminalCell(optionalString(status.App)), safeTerminalCell(optionalString(message)))
}

// terminalWorkingDirectory は、ローカルシェルの前面のプログラムが作業しているフォルダである。
type terminalWorkingDirectory struct{ api.TerminalDirectory }

func (directory terminalWorkingDirectory) writeHuman(stdout io.Writer) {
	fmt.Fprintln(stdout, safeTerminalCell(directory.Path))
}

func readTerminalDirectory(ctx context.Context, engine *engineAPI, sessionID string) (terminalWorkingDirectory, error) {
	var directory terminalWorkingDirectory
	err := engine.getJSON(ctx, terminalSessionPath(sessionID)+"/directory", &directory)
	return directory, err
}
