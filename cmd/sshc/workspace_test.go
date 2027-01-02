package main

import (
	"slices"
	"strings"
	"testing"

	"sshc/internal/api"
)

func TestWorkspaceOperationsAskTheEngineForExactlyTheRequestedChange(t *testing.T) {
	const custom = terminalWorkspacesPath + "/a1b2c3"
	changed := api.TerminalWorkspace{Id: "a1b2c3", Name: "開発"}
	for command, want := range map[string]string{
		"workspace create 検証":                `POST ` + terminalWorkspacesPath + ` {"hidden":false,"name":"検証"}`,
		"workspace create 検証 --hidden":       `POST ` + terminalWorkspacesPath + ` {"hidden":true,"name":"検証"}`,
		"workspace create -- -dev":           `POST ` + terminalWorkspacesPath + ` {"hidden":false,"name":"-dev"}`,
		"workspace rename 開発 検証":             `PATCH ` + custom + ` {"name":"検証"}`,
		"workspace rename Main --auto":       `PATCH ` + terminalWorkspacesPath + `/default {"name":""}`,
		"workspace hide 開発":                  `PATCH ` + custom + ` {"hidden":true}`,
		"workspace unhide agents":            `PATCH ` + terminalWorkspacesPath + `/agents {"hidden":false}`,
		"workspace move 開発 --before default": `PUT ` + custom + `/position {"beforeId":"default"}`,
		"workspace move 開発":                  `PUT ` + custom + `/position {}`,
		"workspace delete a1b2c3 --yes":      `DELETE ` + custom,
	} {
		t.Run(command, func(t *testing.T) {
			engine := terminalsInTwoWorkspaces()
			engine.answers = map[string]any{
				"POST " + terminalWorkspacesPath:               changed,
				"PATCH " + custom:                              changed,
				"PATCH " + terminalWorkspacesPath + "/default": changed,
				"PATCH " + terminalWorkspacesPath + "/agents":  changed,
			}
			run := engine.run(t, strings.Fields(command)...)
			if run.code != 0 || !slices.Equal(run.changes, []string{want}) {
				t.Fatalf("code = %d, stderr = %q\nsent %v\nwant %s", run.code, run.stderr, run.changes, want)
			}
		})
	}
}

func TestWorkspaceListShowsTheNamesTheScreenShows(t *testing.T) {
	run := terminalsInTwoWorkspaces().run(t, "workspace", "list")
	want := "default  shown   Main\nagents  hidden  Agents\na1b2c3  shown   開発\n"
	if run.code != 0 || run.stdout != want {
		t.Fatalf("code = %d, stdout = %q", run.code, run.stdout)
	}
}

func TestWorkspacesThatShareANameAreNotChangedByThatName(t *testing.T) {
	engine := terminalsInTwoWorkspaces()
	engine.workspaces.Workspaces = append(engine.workspaces.Workspaces, api.TerminalWorkspace{Id: "d4e5f6", Name: "開発"})
	for _, command := range []string{"workspace delete 開発 --yes", "terminal move self --workspace 開発"} {
		run := engine.run(t, strings.Fields(command)...)
		if run.code == 0 || len(run.changes) != 0 || !strings.Contains(run.stderr, "more than one") {
			t.Errorf("%s: code = %d, stderr = %q, sent %v", command, run.code, run.stderr, run.changes)
		}
	}
}

func TestANameAnotherWorkspaceHasIsReportedAsTheReason(t *testing.T) {
	refusal := api.Problem{Code: "terminal_workspace_exists"}
	engine := terminalsInTwoWorkspaces()
	engine.answers = map[string]any{
		"POST " + terminalWorkspacesPath:              refusal,
		"PATCH " + terminalWorkspacesPath + "/a1b2c3": refusal,
	}
	for _, command := range []string{"workspace create メイン", "workspace rename 開発 メイン"} {
		run := engine.run(t, strings.Fields(command)...)
		if run.code == 0 || !strings.Contains(run.stderr, "already has that name") {
			t.Errorf("%s: code = %d, stderr = %q", command, run.code, run.stderr)
		}
		asJSON := engine.run(t, strings.Fields(command+" --json")...)
		if !strings.Contains(asJSON.stdout, `"kind":"terminal_workspace_exists"`) {
			t.Errorf("%s --json: stdout = %q", command, asJSON.stdout)
		}
	}
}

func TestDeletingAWorkspaceWithoutATerminalToConfirmChangesNothing(t *testing.T) {
	run := terminalsInTwoWorkspaces().run(t, "workspace", "delete", "開発")
	if run.code == 0 || len(run.changes) != 0 || !strings.Contains(run.stderr, "--yes") {
		t.Fatalf("code = %d, stderr = %q, sent %v", run.code, run.stderr, run.changes)
	}
}

func TestWorkspaceCommandsRefuseIncompleteArguments(t *testing.T) {
	for _, command := range []string{
		"workspace", "workspace paint", "workspace list 開発", "workspace create", "workspace create a b",
		"workspace rename 開発", "workspace rename 開発 検証 --auto", "workspace hide", "workspace delete a b",
		"workspace move 開発 --before=",
	} {
		if called, err := parseInvocation(append([]string{"sshc"}, strings.Fields(command)...)); err == nil {
			t.Errorf("%s was accepted as %+v", command, called.Workspace)
		}
	}
}
