package main

import (
	"context"
	"fmt"
	"io"
	"net/http"

	"sshc/internal/api"
)

const terminalRestorePath = "/api/v1/terminal/restore"

// terminalRestoreRequest は、前のsshcエンジンが開いていたセッションをどうするかである。どちらも立っていなければ開き直す。
type terminalRestoreRequest struct {
	// List は、開き直せるセッションを見るだけにする。
	List bool
	// Discard は、開き直さずに記録を消す。
	Discard bool
	// StartPrograms は、前面で動いていた Claude Code を、同じ会話で起動し直す。
	StartPrograms bool
}

var terminalRestoreOptions = commandOptions{command: "terminal restore", options: []commandOption{
	switchOption("--list"), switchOption("--discard"), switchOption("--start-programs"), jsonOption,
}}

func readTerminalRestore(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalRestoreOptions.parseWithoutPositionals(args)
	if err != nil {
		return err
	}
	request := terminalRestoreRequest{
		List: arguments.has("--list"), Discard: arguments.has("--discard"), StartPrograms: arguments.has("--start-programs"),
	}
	if (request.List && request.Discard) || (request.StartPrograms && (request.List || request.Discard)) {
		return fmt.Errorf("terminal restore accepts only one of --list, --discard, and --start-programs")
	}
	parsed.Restore, parsed.JSON = request, arguments.has("--json")
	return nil
}

// restorableTerminals は、開き直せるセッションの一覧である。
type restorableTerminals struct{ api.TerminalRestoreOffer }

func (offer restorableTerminals) writeHuman(stdout io.Writer) {
	if len(offer.Sessions) == 0 {
		fmt.Fprintln(stdout, "There are no sessions to reopen.")
		return
	}
	for _, session := range offer.Sessions {
		name := session.PinnedTitle
		if name == nil {
			name = session.Alias
		}
		fmt.Fprintf(stdout, "%-5s  %s  %s  %s\n", session.Kind, safeTerminalCell(optionalString(name)),
			safeTerminalCell(optionalString(session.WorkingDirectory)), safeTerminalCell(optionalString(session.Program)))
	}
}

// restoredTerminals は、開き直した結果である。
type restoredTerminals struct{ api.TerminalRestoreResult }

func (restored restoredTerminals) writeHuman(stdout io.Writer) {
	fmt.Fprintf(stdout, "opened  %d\nfailed  %d\n", restored.Opened, restored.Failed)
}

// discardedRestore は、開き直さずに記録を消したことである。
type discardedRestore struct {
	Discarded bool `json:"discarded"`
}

func (discardedRestore) writeHuman(stdout io.Writer) {
	fmt.Fprintln(stdout, "The sessions from before the engine stopped will not be reopened.")
}

func restoreTerminals(ctx context.Context, engine *engineAPI, request terminalRestoreRequest) (terminalHumanResult, error) {
	switch {
	case request.List:
		var offer api.TerminalRestoreOffer
		err := engine.getJSON(ctx, terminalRestorePath, &offer)
		return restorableTerminals{offer}, err
	case request.Discard:
		err := engine.sendJSON(ctx, http.MethodDelete, terminalRestorePath, nil, nil)
		return discardedRestore{Discarded: true}, err
	}
	var restored api.TerminalRestoreResult
	err := engine.sendJSON(ctx, http.MethodPost, terminalRestorePath,
		api.TerminalRestoreRequest{StartPrograms: request.StartPrograms}, &restored)
	return restoredTerminals{restored}, err
}
