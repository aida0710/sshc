package main

import (
	"fmt"
	"slices"
	"strings"
)

type workspaceAction uint8

const (
	workspaceList workspaceAction = iota
	workspaceCreate
	workspaceRename
	workspaceHide
	workspaceUnhide
	workspaceMove
	workspaceDelete
)

// workspaceInvocation は、sshc workspace の解析済みの引数である。
type workspaceInvocation struct {
	Action workspaceAction
	// Selector は、操作するワークスペースの ID か名前である。list と create では空になる。
	Selector string
	// Name は、create と rename が付ける名前である。
	Name string
	// ResetName は rename --auto で立つ。組み込みのワークスペースを、画面の既定の名前に戻す。
	ResetName bool
	// Hidden は、create で、隠したまま作る。
	Hidden bool
	// Before は、move で、この前に置くワークスペースの ID か名前である。空なら最後に置く。
	Before string
	Yes    bool
	JSON   bool
}

// workspaceActionDefinition は、操作 1 つの引数の読み方である。
type workspaceActionDefinition struct {
	action  workspaceAction
	options []commandOption
	// read は、オプションと位置引数を分けたあとの引数を読む。
	read func(arguments commandArguments, parsed *workspaceInvocation) error
}

var workspaceActions = map[string]workspaceActionDefinition{
	"list":   {action: workspaceList, options: []commandOption{jsonOption}, read: readNoWorkspace},
	"create": {action: workspaceCreate, options: []commandOption{switchOption("--hidden"), jsonOption}, read: readWorkspaceCreate},
	"rename": {action: workspaceRename, options: []commandOption{switchOption("--auto"), jsonOption}, read: readWorkspaceRename},
	"hide":   {action: workspaceHide, options: []commandOption{jsonOption}, read: readOneWorkspace},
	"unhide": {action: workspaceUnhide, options: []commandOption{jsonOption}, read: readOneWorkspace},
	"move":   {action: workspaceMove, options: []commandOption{valueOption("--before"), jsonOption}, read: readWorkspaceMove},
	"delete": {action: workspaceDelete, options: []commandOption{yesOption}, read: readOneWorkspace},
}

func parseWorkspaceInvocation(args []string) (invocation, error) {
	if helpRequested(args) {
		return helpInvocation(canonicalCLICommand(cliCommandWorkspace)), nil
	}
	if len(args) == 0 {
		return invalidInvocation(missingActionMessage("workspace"))
	}
	definition, known := workspaceActions[args[0]]
	if !known {
		return invalidInvocation(fmt.Sprintf("unknown workspace action %q", args[0]))
	}
	if helpRequested(args[1:]) {
		return helpInvocation(canonicalCLICommand(cliCommandWorkspace) + " " + args[0]), nil
	}
	arguments, err := commandOptions{
		command: "workspace " + args[0], options: definition.options, endsAtDelimiter: true,
	}.parse(args[1:])
	if err != nil {
		return invalidInvocation(err.Error())
	}
	// 「-」で始まる名前は「--」の後ろに書く。名前を受けない操作でも、余った引数として断れるように合わせる。
	arguments.positionals = slices.Concat(arguments.positionals, arguments.rest)
	parsed := workspaceInvocation{
		Action: definition.action, JSON: arguments.has(jsonOption.name), Yes: arguments.has(yesOption.name),
	}
	if err := definition.read(arguments, &parsed); err != nil {
		return invalidInvocation(err.Error())
	}
	return invocation{Kind: invocationWorkspace, JSON: parsed.JSON, Yes: parsed.Yes, Workspace: &parsed}, nil
}

func readNoWorkspace(arguments commandArguments, _ *workspaceInvocation) error {
	if len(arguments.positionals) != 0 {
		return fmt.Errorf("%s does not take %q", arguments.command, arguments.positionals[0])
	}
	return nil
}

func readOneWorkspace(arguments commandArguments, parsed *workspaceInvocation) error {
	if len(arguments.positionals) != 1 || strings.TrimSpace(arguments.positionals[0]) == "" {
		return fmt.Errorf("%s requires one workspace ID or name", arguments.command)
	}
	parsed.Selector = arguments.positionals[0]
	return nil
}

func readWorkspaceCreate(arguments commandArguments, parsed *workspaceInvocation) error {
	if len(arguments.positionals) != 1 || strings.TrimSpace(arguments.positionals[0]) == "" {
		return fmt.Errorf("%s requires one name", arguments.command)
	}
	parsed.Name, parsed.Hidden = arguments.positionals[0], arguments.has("--hidden")
	return nil
}

func readWorkspaceRename(arguments commandArguments, parsed *workspaceInvocation) error {
	if len(arguments.positionals) == 0 || strings.TrimSpace(arguments.positionals[0]) == "" {
		return fmt.Errorf("%s requires a workspace ID or name", arguments.command)
	}
	parsed.Selector = arguments.positionals[0]
	var err error
	parsed.Name, parsed.ResetName, err = readNameOrAuto(arguments, "name", arguments.positionals[1:])
	return err
}

func readWorkspaceMove(arguments commandArguments, parsed *workspaceInvocation) error {
	before, found := arguments.value("--before")
	if found && strings.TrimSpace(before) == "" {
		return fmt.Errorf("%s --before requires a workspace ID or name", arguments.command)
	}
	parsed.Before = before
	return readOneWorkspace(arguments, parsed)
}
