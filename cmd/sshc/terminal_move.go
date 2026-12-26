package main

import (
	"context"
	"fmt"
	"net/http"
	"strings"

	"sshc/internal/api"
)

var terminalMoveOptions = commandOptions{command: "terminal move", options: []commandOption{
	valueOption("--workspace"), valueOption("--before"), jsonOption,
}}

func readTerminalMove(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalMoveOptions.parseWithoutPositionals(args)
	if err != nil {
		return err
	}
	parsed.Workspace, _ = arguments.value("--workspace")
	before, hasBefore := arguments.value("--before")
	if strings.TrimSpace(parsed.Workspace) == "" && !hasBefore {
		return fmt.Errorf("terminal move requires --workspace, --before, or both")
	}
	if hasBefore {
		if err := validateTerminalSelector(before); err != nil {
			return err
		}
	}
	parsed.Before, parsed.JSON = before, arguments.has("--json")
	return nil
}

// moveTerminalSession は、session を called.Workspace のワークスペースへ移し、called.Before のセッションの前に、
// 無ければ最後に置く。ワークスペースを書かなければ、called.Before のセッションがいる所へ移す。
func moveTerminalSession(
	ctx context.Context, engine *engineAPI, called terminalInvocation, sessions terminalSessionChoice,
) (api.TerminalSession, error) {
	request := api.MoveTerminalSessionRequest{}
	if called.Before != "" {
		before, err := called.findSession(sessions.all, called.Before)
		if err != nil {
			return api.TerminalSession{}, err
		}
		request.BeforeId, request.WorkspaceId = &before.Id, before.WorkspaceId
	}
	if called.Workspace != "" {
		workspace, err := resolveTerminalWorkspace(ctx, engine, called.Workspace)
		if err != nil {
			return api.TerminalSession{}, err
		}
		request.WorkspaceId = workspace
	}
	return changeTerminalSession(ctx, engine, sessions.chosen.Id, terminalSessionChange{
		method: http.MethodPut, path: "/workspace", body: request,
	})
}
