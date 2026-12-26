package main

import (
	"context"
	"fmt"
	"slices"

	"sshc/internal/api"
	"sshc/internal/terminalworkspace"
)

// builtInWorkspaceDisplayNames は、名前の無い組み込みのワークスペースを画面が出す名前である
// （web/src/i18n/messages の en.ts と ja.ts の workspace.defaultName と workspace.agentsName）。
// ユーザーは画面に見える名前で --workspace を書くので、画面の言語によらずどちらの名前でも選べるようにする。
var builtInWorkspaceDisplayNames = map[string][]string{
	terminalworkspace.DefaultID: {"Main", "メイン"},
	terminalworkspace.AgentsID:  {"Agents", "エージェント"},
}

// resolveTerminalWorkspace は、--workspace の値をワークスペースの ID にする。空なら、
// コマンドで開いたセッションを画面に混ぜないよう、非表示の agents にする。ID と名前の
// どちらでも選べる。
func resolveTerminalWorkspace(ctx context.Context, engine *engineAPI, requested string) (string, error) {
	if requested == "" {
		return terminalworkspace.AgentsID, nil
	}
	listed, err := terminalWorkspaces(ctx, engine)
	if err != nil {
		return "", err
	}
	workspace, err := findTerminalWorkspace(listed.Workspaces, requested)
	return workspace.Id, err
}

func terminalWorkspaces(ctx context.Context, engine *engineAPI) (api.TerminalWorkspaceList, error) {
	var listed api.TerminalWorkspaceList
	err := engine.getJSON(ctx, terminalWorkspacesPath, &listed)
	return listed, err
}

// terminalWorkspaceDisplayName は、ワークスペースの名前を返す。名前の無い組み込みのものは、英語の画面が出す名前にする。
func terminalWorkspaceDisplayName(workspace api.TerminalWorkspace) string {
	if names := builtInWorkspaceDisplayNames[workspace.Id]; workspace.Name == "" && len(names) > 0 {
		return names[0]
	}
	return workspace.Name
}

// findTerminalWorkspace は、ID が同じワークスペース、ユーザーが付けた名前が同じもの、名前の無い組み込みの
// ワークスペースのうち画面の名前が同じもの、の順に探す。ユーザーが「Main」のような名前を付けたワークスペースは、
// 画面の言語で変わる組み込みの名前より先に選ぶ。名前を付け直した組み込みのものは、画面にもその名前が
// 出るので、付けた名前だけで選ぶ。
//
// 同じ名前のワークスペースは幾つでも作れる。名前が重なっていれば、違うものを消したり移したりしないよう断る。
func findTerminalWorkspace(workspaces []api.TerminalWorkspace, requested string) (api.TerminalWorkspace, error) {
	for _, matches := range []func(api.TerminalWorkspace) bool{
		func(workspace api.TerminalWorkspace) bool { return workspace.Id == requested },
		func(workspace api.TerminalWorkspace) bool { return workspace.Name != "" && workspace.Name == requested },
		func(workspace api.TerminalWorkspace) bool {
			return workspace.Name == "" && slices.Contains(builtInWorkspaceDisplayNames[workspace.Id], requested)
		},
	} {
		var found []api.TerminalWorkspace
		for _, workspace := range workspaces {
			if matches(workspace) {
				found = append(found, workspace)
			}
		}
		switch len(found) {
		case 0:
		case 1:
			return found[0], nil
		default:
			return api.TerminalWorkspace{}, fmt.Errorf("%w: %q", errTerminalWorkspaceAmbiguous, requested)
		}
	}
	return api.TerminalWorkspace{}, fmt.Errorf("%w: %q", errTerminalWorkspaceNotFound, requested)
}

// workspaceNameByID は、id のワークスペースの名前を返す。一覧に無ければ ID のまま返す。
func workspaceNameByID(workspaces []api.TerminalWorkspace, id string) string {
	for _, workspace := range workspaces {
		if workspace.Id == id {
			return terminalWorkspaceDisplayName(workspace)
		}
	}
	return id
}

// terminalSessionListing は、terminal list の結果である。JSON は engine の一覧と同じ形で、
// 人が読む表だけがワークスペースを名前で出す。
type terminalSessionListing struct {
	api.TerminalSessionList
	workspaces []api.TerminalWorkspace
}

func listTerminalSessions(ctx context.Context, engine *engineAPI) (terminalSessionListing, error) {
	sessions, err := terminalSessions(ctx, engine)
	if err != nil {
		return terminalSessionListing{}, err
	}
	listed, err := terminalWorkspaces(ctx, engine)
	return terminalSessionListing{TerminalSessionList: sessions, workspaces: listed.Workspaces}, err
}
