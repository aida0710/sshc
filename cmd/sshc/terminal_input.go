package main

import (
	"context"
	"fmt"
	"net/http"

	"sshc/internal/api"
	"sshc/internal/terminal"
)

// terminalInput は、セッションへ送るコマンド、保存したスニペット、キーのうちの1つである。
type terminalInput struct {
	command   *string
	snippetID *string
	// inputs は、スニペットの変数の値である。
	inputs map[string]string
	// submit は、command とスニペットのあとに Enter を送るか。keys には付けない。
	submit *bool
	keys   *[]string
}

// sendTerminalInput は、input を engine に確かめてもらい、確かめたときと同じプロセスにだけ送る。
func sendTerminalInput(
	ctx context.Context, engine *engineAPI, session api.TerminalSession, input terminalInput,
) (api.TerminalCommandResult, error) {
	target := api.TerminalCommandTargetRequest{TargetId: "cli", SessionId: session.Id}
	inputs := input.inputs
	if inputs == nil {
		inputs = map[string]string{}
	}
	request := api.TerminalCommandPreviewRequest{
		Command: input.command, SnippetId: input.snippetID, Submit: input.submit, Keys: input.keys,
		Inputs: inputs, Targets: []api.TerminalCommandTargetRequest{target},
	}
	var preview api.TerminalCommandPreview
	if err := engine.sendJSON(ctx, http.MethodPost, "/api/v1/terminal/commands/preview", request, &preview); err != nil {
		return api.TerminalCommandResult{}, err
	}
	if preview.Evidence == "" || preview.ActionToken == "" || len(preview.Targets) != 1 ||
		preview.Targets[0].SessionId != session.Id || preview.Targets[0].TargetId != target.TargetId {
		return api.TerminalCommandResult{}, errEngineInvalidResponse
	}
	dispatch := api.TerminalCommandDispatchRequest{
		Command: request.Command, SnippetId: request.SnippetId, Submit: request.Submit, Keys: request.Keys,
		Inputs: request.Inputs, Targets: request.Targets, Evidence: preview.Evidence,
	}
	var response api.TerminalCommandDispatchResponse
	if err := engine.sendJSONWithAction(ctx, http.MethodPost, "/api/v1/terminal/commands",
		preview.ActionToken, dispatch, &response); err != nil {
		return api.TerminalCommandResult{}, err
	}
	if len(response.Results) != 1 || response.Results[0].SessionId != session.Id ||
		response.Results[0].TargetId != target.TargetId {
		return api.TerminalCommandResult{}, errEngineInvalidResponse
	}
	if response.Results[0].Status != api.TerminalCommandResultStatusDelivered {
		return api.TerminalCommandResult{}, errTerminalDeliveryFailed
	}
	return response.Results[0], nil
}

var terminalPressOptions = commandOptions{
	command: "terminal press", options: []commandOption{jsonOption},
}

func readTerminalPress(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalPressOptions.parse(args)
	if err != nil {
		return err
	}
	if len(arguments.positionals) == 0 || len(arguments.positionals) > terminal.MaxKeys {
		return fmt.Errorf("terminal press requires from 1 to %d keys", terminal.MaxKeys)
	}
	if _, err := terminal.KeyInput(arguments.positionals, false); err != nil {
		return fmt.Errorf("terminal press: %w", err)
	}
	parsed.Keys, parsed.JSON = arguments.positionals, arguments.has("--json")
	return nil
}
