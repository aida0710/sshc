package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"

	"sshc/internal/api"
	"sshc/internal/terminalworkspace"
)

const terminalWorkspacesPath = "/api/v1/terminal/workspaces"

func terminalWorkspacePath(id string) string {
	return terminalWorkspacesPath + "/" + url.PathEscape(id)
}

func runWorkspace(ctx context.Context, called workspaceInvocation, environment commandEnvironment) int {
	stdout, stderr := environment.stdout, environment.stderr
	engine, err := openEngineAPI(ctx, environment.stateDir, environment.client)
	if err != nil {
		return finishTerminalFailure(called.JSON, err, stdout, stderr)
	}
	defer func() { _ = engine.Close() }()

	if called.Action == workspaceDelete {
		return deleteTerminalWorkspace(ctx, engine, called, environment)
	}
	result, err := executeWorkspace(ctx, engine, called)
	if err != nil {
		return finishTerminalFailure(called.JSON, err, stdout, stderr)
	}
	if called.JSON {
		if err := writeCommandSuccess(stdout, result); err != nil {
			return exitFailure
		}
		return 0
	}
	result.writeHuman(stdout)
	return 0
}

// workspaceListing は、並び順のワークスペースの一覧である。
type workspaceListing struct{ api.TerminalWorkspaceList }

func (listing workspaceListing) writeHuman(stdout io.Writer) {
	for _, workspace := range listing.Workspaces {
		changedWorkspace{workspace}.writeHuman(stdout)
	}
}

// changedWorkspace は、作ったか変えたワークスペースである。
type changedWorkspace struct{ api.TerminalWorkspace }

func (changed changedWorkspace) writeHuman(stdout io.Writer) {
	visibility := "shown"
	if changed.Hidden {
		visibility = "hidden"
	}
	fmt.Fprintf(stdout, "%s  %-6s  %s\n", safeTerminalCell(changed.Id), visibility,
		safeTerminalCell(terminalWorkspaceDisplayName(changed.TerminalWorkspace)))
}

func executeWorkspace(ctx context.Context, engine *engineAPI, called workspaceInvocation) (terminalHumanResult, error) {
	if called.Action == workspaceCreate {
		var created changedWorkspace
		err := engine.sendJSON(ctx, http.MethodPost, terminalWorkspacesPath,
			api.CreateTerminalWorkspaceRequest{Name: called.Name, Hidden: &called.Hidden}, &created)
		return created, err
	}
	listed, err := terminalWorkspaces(ctx, engine)
	if err != nil || called.Action == workspaceList {
		return workspaceListing{listed}, err
	}
	workspace, err := findTerminalWorkspace(listed.Workspaces, called.Selector)
	if err != nil {
		return nil, err
	}
	if called.Action == workspaceMove {
		return moveTerminalWorkspace(ctx, engine, workspaceMovement{listed: listed.Workspaces, moved: workspace, before: called.Before})
	}
	var changed changedWorkspace
	err = engine.sendJSON(ctx, http.MethodPatch, terminalWorkspacePath(workspace.Id), workspaceUpdate(called), &changed)
	return changed, err
}

// workspaceUpdate は、rename・hide・unhide が変える項目だけの本文を作る。rename --auto では名前を空で送る。
// engine は、組み込みのワークスペースにだけ空の名前を許し、画面の既定の名前に戻す。
func workspaceUpdate(called workspaceInvocation) api.UpdateTerminalWorkspaceRequest {
	if called.Action == workspaceRename {
		return api.UpdateTerminalWorkspaceRequest{Name: &called.Name}
	}
	hidden := called.Action == workspaceHide
	return api.UpdateTerminalWorkspaceRequest{Hidden: &hidden}
}

// workspaceMovement は、ワークスペースの並べ替えである。before が空なら最後に置く。
type workspaceMovement struct {
	listed []api.TerminalWorkspace
	moved  api.TerminalWorkspace
	before string
}

func moveTerminalWorkspace(ctx context.Context, engine *engineAPI, movement workspaceMovement) (workspaceListing, error) {
	request := api.MoveTerminalWorkspaceRequest{}
	if movement.before != "" {
		before, err := findTerminalWorkspace(movement.listed, movement.before)
		if err != nil {
			return workspaceListing{}, err
		}
		request.BeforeId = &before.Id
	}
	var moved workspaceListing
	err := engine.sendJSON(ctx, http.MethodPut, terminalWorkspacePath(movement.moved.Id)+"/position", request, &moved)
	return moved, err
}

// deleteTerminalWorkspace は、確認のあとでワークスペースを消す。中のセッションは、engine が閉じずに default へ移す。
func deleteTerminalWorkspace(
	ctx context.Context, engine *engineAPI, called workspaceInvocation, environment commandEnvironment,
) int {
	stdout, stderr := environment.stdout, environment.stderr
	listed, err := terminalWorkspaces(ctx, engine)
	if err != nil {
		return finishTerminalFailure(false, err, stdout, stderr)
	}
	workspace, err := findTerminalWorkspace(listed.Workspaces, called.Selector)
	if err != nil {
		return finishTerminalFailure(false, err, stdout, stderr)
	}
	name := safeTerminalCell(terminalWorkspaceDisplayName(workspace))
	confirmed, exit := confirmAction(ctx, called.Yes,
		fmt.Sprintf("Delete the workspace \"%s\"? Its terminals stay open and move to \"%s\". [y/N] ",
			name, safeTerminalCell(workspaceNameByID(listed.Workspaces, terminalworkspace.DefaultID))),
		systemActionConfirmer, stderr)
	if exit != 0 {
		return exit
	}
	if !confirmed {
		fmt.Fprintln(stdout, "No changes made.")
		return 0
	}
	if err := engine.sendJSON(ctx, http.MethodDelete, terminalWorkspacePath(workspace.Id), nil, &listed); err != nil {
		return finishTerminalFailure(false, err, stdout, stderr)
	}
	fmt.Fprintf(stdout, "deleted  %s  %s\n", safeTerminalCell(workspace.Id), name)
	return 0
}
