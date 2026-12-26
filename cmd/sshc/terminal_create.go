package main

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"strings"

	"sshc/internal/api"
	"sshc/internal/validate"
)

var terminalCreateOptions = commandOptions{command: "terminal create", options: []commandOption{
	valueOption("--workspace"), valueOption("--directory"), valueOption("--profile"), jsonOption,
}}

func readTerminalCreate(args []string, parsed *terminalInvocation) error {
	if len(args) < 1 || (args[0] != "shell" && args[0] != "ssh") {
		return fmt.Errorf("terminal create requires shell or ssh")
	}
	parsed.Kind = args[0]
	remaining := args[1:]
	if parsed.Kind == "ssh" {
		if len(remaining) == 0 || remaining[0] == "" || strings.HasPrefix(remaining[0], "-") {
			return fmt.Errorf("terminal create ssh requires an alias or user@host[:port]")
		}
		parsed.Alias, remaining = remaining[0], remaining[1:]
	}
	arguments, err := terminalCreateOptions.parseWithoutPositionals(remaining)
	if err != nil {
		return err
	}
	for option, target := range map[string]*string{
		"--workspace": &parsed.Workspace, "--directory": &parsed.Directory, "--profile": &parsed.ShellProfile,
	} {
		value, found := arguments.value(option)
		if found && strings.TrimSpace(value) == "" {
			return fmt.Errorf("terminal create %s requires a value", option)
		}
		*target = value
	}
	if parsed.ShellProfile != "" && parsed.Kind != "shell" {
		return fmt.Errorf("terminal create accepts --profile only for shell")
	}
	if parsed.Directory != "" && parsed.Kind == "shell" {
		// エンジンは、このコマンドとは別のフォルダで動いている。相対パスは、コマンドを実行した所から数える。
		if parsed.Directory, err = filepath.Abs(parsed.Directory); err != nil {
			return fmt.Errorf("terminal create --directory: %w", err)
		}
	}
	parsed.JSON = arguments.has("--json")
	return nil
}

func createTerminalSession(ctx context.Context, engine *engineAPI, called terminalInvocation) (api.TerminalSession, error) {
	workspace, err := resolveTerminalWorkspace(ctx, engine, called.Workspace)
	if err != nil {
		return api.TerminalSession{}, err
	}
	var opened api.OpenTerminalSessionResponse
	if err := engine.sendJSON(ctx, http.MethodPost, "/api/v1/terminal/sessions",
		openTerminalRequest(called, workspace), &opened); err != nil {
		return api.TerminalSession{}, err
	}
	if opened.Session.Id == "" {
		return api.TerminalSession{}, errEngineInvalidResponse
	}
	// The stream ticket is a browser attachment credential. The control CLI
	// neither needs nor exposes it.
	return opened.Session, nil
}

func openTerminalRequest(called terminalInvocation, workspace string) api.OpenTerminalSessionRequest {
	request := api.OpenTerminalSessionRequest{
		Kind: api.OpenTerminalSessionRequestKind(called.Kind), WorkspaceId: &workspace,
	}
	// 接続名は @ を含まないので、保存していない接続先（user@host[:port]）と取り違えない。
	if _, direct := validate.ParseDirectDestination(called.Alias); direct {
		request.Destination = &called.Alias
	} else if called.Alias != "" {
		request.Alias = &called.Alias
	}
	if called.Directory != "" {
		request.Cwd = &called.Directory
	}
	if called.ShellProfile != "" {
		request.ProfileId = &called.ShellProfile
	}
	return request
}
