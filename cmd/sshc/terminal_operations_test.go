package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"sshc/internal/api"
	"sshc/internal/terminal"
	"sshc/internal/terminalworkspace"
)

const otherTerminalTestID = "fedcba9876543210fedcba9876543210"

// commandRun は、コマンドを 1 回実行した結果である。
type commandRun struct {
	code           int
	stdout, stderr string
	// changes は、engine へ送った GET 以外の要求で、「メソッド パス 本文」の形にしてある。
	changes []string
}

// scriptedTerminalEngine は、ターミナルとワークスペースの一覧を返す engine の代わりである。
type scriptedTerminalEngine struct {
	sessions   api.TerminalSessionList
	workspaces api.TerminalWorkspaceList
	// answers は、一覧のほかに返す答えで、「メソッド パス」で引く。無い要求には、sessions を返す。
	answers map[string]any
}

func (engine scriptedTerminalEngine) answer(request *http.Request) any {
	if answer, found := engine.answers[request.Method+" "+request.URL.Path]; found {
		return answer
	}
	if strings.HasPrefix(request.URL.Path, terminalWorkspacesPath) {
		return engine.workspaces
	}
	return engine.sessions
}

// run は、sshc のコマンドを、self が terminalTestID を指すシェルの中で実行する。
func (engine scriptedTerminalEngine) run(t *testing.T, arguments ...string) commandRun {
	t.Helper()
	harness, server, stateDir := newSyncCommandHarness(t, func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		answer := engine.answer(request)
		if refused, isRefused := answer.(api.Problem); isRefused {
			response.WriteHeader(http.StatusConflict)
			answer = refused
		}
		_ = json.NewEncoder(response).Encode(answer)
	})
	defer server.Close()
	called, err := parseInvocation(append([]string{"sshc"}, arguments...))
	if err != nil {
		t.Fatal(err)
	}
	var stdout, stderr strings.Builder
	environment := commandEnvironment{
		stateDir: stateDir, client: server.Client(), stdout: &stdout, stderr: &stderr,
		lookup: lookupIn(map[string]string{terminal.SessionIDVariable: terminalTestID}),
	}
	run := commandRun{}
	if called.Kind == invocationWorkspace {
		run.code = runWorkspace(context.Background(), *called.Workspace, environment)
	} else {
		run.code = runTerminal(context.Background(), *called.Terminal, environment)
	}
	run.stdout, run.stderr = stdout.String(), stderr.String()
	for index, method := range harness.methods {
		if method != http.MethodGet {
			run.changes = append(run.changes, strings.TrimSpace(method+" "+harness.paths[index]+" "+string(harness.bodies[index])))
		}
	}
	return run
}

// terminalsInTwoWorkspaces は、自分のセッションが default に、もう 1 つが「開発」にある engine である。
func terminalsInTwoWorkspaces() scriptedTerminalEngine {
	own, other := terminalTestSession("connected"), terminalTestSession("connected")
	own.WorkspaceId = terminalworkspace.DefaultID
	other.Id, other.WorkspaceId = otherTerminalTestID, "a1b2c3"
	return scriptedTerminalEngine{
		sessions:   api.TerminalSessionList{Sessions: []api.TerminalSession{own, other}},
		workspaces: terminalTestWorkspaces(api.TerminalWorkspace{Id: "a1b2c3", Name: "開発"}),
	}
}

func TestTerminalOperationsAskTheEngineForExactlyTheRequestedChange(t *testing.T) {
	const own = "/api/v1/terminal/sessions/" + terminalTestID
	for command, want := range map[string]string{
		"terminal move self --workspace 開発":                              `PUT ` + own + `/workspace {"workspaceId":"a1b2c3"}`,
		"terminal move self --before fedcba98":                           `PUT ` + own + `/workspace {"beforeId":"` + otherTerminalTestID + `","workspaceId":"a1b2c3"}`,
		"terminal move fedcba98 --before self":                           `PUT /api/v1/terminal/sessions/` + otherTerminalTestID + `/workspace {"beforeId":"` + terminalTestID + `","workspaceId":"default"}`,
		"terminal close self":                                            `DELETE ` + own,
		"terminal close self --allow-undo":                               `POST ` + own + `/close`,
		"terminal reconnect self":                                        `POST ` + own + `/reconnect`,
		"terminal stop-reconnect self":                                   `POST ` + own + `/reconnect/stop`,
		"terminal stop-forward self f1":                                  `DELETE ` + own + `/forwards/f1`,
		"terminal create shell --workspace 開発 --profile fish":            `POST /api/v1/terminal/sessions {"kind":"shell","profileId":"fish","workspaceId":"a1b2c3"}`,
		"terminal create ssh pelican --directory ~/src":                  `POST /api/v1/terminal/sessions {"alias":"pelican","cwd":"~/src","kind":"ssh","workspaceId":"agents"}`,
		"terminal create ssh deploy@pelican.example:2222 --workspace 開発": `POST /api/v1/terminal/sessions {"destination":"deploy@pelican.example:2222","kind":"ssh","workspaceId":"a1b2c3"}`,
	} {
		t.Run(command, func(t *testing.T) {
			engine := terminalsInTwoWorkspaces()
			engine.answers = map[string]any{
				"POST /api/v1/terminal/sessions": api.OpenTerminalSessionResponse{Session: terminalTestSession("connecting")},
			}
			run := engine.run(t, strings.Fields(command)...)
			if run.code != 0 || !slices.Equal(run.changes, []string{want}) {
				t.Fatalf("code = %d, stderr = %q\nsent %v\nwant %s", run.code, run.stderr, run.changes, want)
			}
		})
	}
}

// エンジンは、このコマンドとは別のフォルダで動いている。相対パスのまま渡すと、違うフォルダで開く。
func TestCreatingAShellCountsARelativeDirectoryFromWhereTheCommandRuns(t *testing.T) {
	directory := t.TempDir()
	t.Chdir(directory)
	workingDirectory, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	engine := terminalsInTwoWorkspaces()
	engine.answers = map[string]any{
		"POST /api/v1/terminal/sessions": api.OpenTerminalSessionResponse{Session: terminalTestSession("connecting")},
	}
	run := engine.run(t, "terminal", "create", "shell", "--directory", "src")
	if run.code != 0 || len(run.changes) != 1 {
		t.Fatalf("code = %d, stderr = %q, sent %v", run.code, run.stderr, run.changes)
	}
	var request api.OpenTerminalSessionRequest
	if err := json.Unmarshal([]byte(strings.TrimPrefix(run.changes[0], "POST /api/v1/terminal/sessions ")), &request); err != nil {
		t.Fatal(err)
	}
	if request.Cwd == nil || *request.Cwd != filepath.Join(workingDirectory, "src") {
		t.Fatalf("sent %s; want the directory under %s", run.changes[0], workingDirectory)
	}
}

func TestClosingWithUndoTellsHowToReopenTheTerminal(t *testing.T) {
	engine := terminalsInTwoWorkspaces()
	engine.sessions.Closed = &[]api.TerminalClosedSession{{Id: terminalTestID, Title: "zsh", UndoSeconds: 10}}
	run := engine.run(t, "terminal", "close", "self", "--allow-undo")
	if run.code != 0 || !strings.Contains(run.stdout, "undo-close "+terminalTestID+" within 10 seconds") {
		t.Fatalf("code = %d, stdout = %q", run.code, run.stdout)
	}
}

func TestUndoingACloseFindsTheTerminalAmongTheClosedOnes(t *testing.T) {
	engine := terminalsInTwoWorkspaces()
	closed := api.TerminalSessionList{
		Sessions: engine.sessions.Sessions[:1],
		Closed:   &[]api.TerminalClosedSession{{Id: otherTerminalTestID, Title: "zsh", UndoSeconds: 3}},
	}
	path := "/api/v1/terminal/sessions/" + otherTerminalTestID + "/undo-close"
	engine.answers = map[string]any{"GET /api/v1/terminal/sessions": closed}
	run := engine.run(t, "terminal", "undo-close", "fedcba98")
	if run.code != 0 || !slices.Equal(run.changes, []string{"POST " + path}) {
		t.Fatalf("code = %d, stderr = %q, sent %v", run.code, run.stderr, run.changes)
	}
	listed := engine.run(t, "terminal", "list")
	if !strings.Contains(listed.stdout, otherTerminalTestID+"  closed") || !strings.Contains(listed.stdout, "within 3s") {
		t.Fatalf("list = %q; want the closed terminal with its remaining time", listed.stdout)
	}
	open := engine.run(t, "terminal", "undo-close", "01234567", "--json")
	if open.code == 0 || len(open.changes) != 0 || !strings.Contains(open.stdout, "terminal_close_not_undoable") {
		t.Fatalf("undoing the close of an open terminal: code = %d, sent %v, stdout = %q", open.code, open.changes, open.stdout)
	}
}

func TestForwardingAPortReportsTheForwardThatWasOpened(t *testing.T) {
	engine := terminalsInTwoWorkspaces()
	saved := api.TerminalForward{Id: "f1", Kind: "local", Listen: "127.0.0.1:8080", To: "mirage:80"}
	opened := api.TerminalForward{Id: "f2", Kind: "local", Listen: "127.0.0.1:40123", To: "mirage:5432"}
	engine.sessions.Sessions[0].Forwards = &[]api.TerminalForward{saved}
	after := terminalTestSession("connected")
	after.Forwards = &[]api.TerminalForward{saved, opened}
	path := "/api/v1/terminal/sessions/" + terminalTestID + "/forwards"
	engine.answers = map[string]any{"POST " + path: api.TerminalSessionList{Sessions: []api.TerminalSession{after}}}

	run := engine.run(t, "terminal", "forward", "self", "local", "0", "mirage:5432")
	want := `POST ` + path + ` {"destination":"mirage:5432","kind":"local","listenPort":0}`
	if run.code != 0 || !slices.Equal(run.changes, []string{want}) {
		t.Fatalf("code = %d, stderr = %q, sent %v", run.code, run.stderr, run.changes)
	}
	if !strings.HasPrefix(run.stdout, "f2 ") || !strings.Contains(run.stdout, "127.0.0.1:40123 -> mirage:5432") {
		t.Fatalf("stdout = %q; want only the new forward", run.stdout)
	}
}

func TestRestoringTerminalsOnlyListsThemWhenAsked(t *testing.T) {
	alias, program := "pelican", "Claude Code"
	engine := scriptedTerminalEngine{answers: map[string]any{
		"GET " + terminalRestorePath: api.TerminalRestoreOffer{Sessions: []api.TerminalRestoreSession{
			{Kind: "ssh", Alias: &alias, Program: &program, WorkspaceId: "default"},
		}},
		"POST " + terminalRestorePath: api.TerminalRestoreResult{Opened: 1},
	}}
	listed := engine.run(t, "terminal", "restore", "--list")
	if listed.code != 0 || len(listed.changes) != 0 || !strings.Contains(listed.stdout, "pelican") {
		t.Fatalf("--list: code = %d, sent %v, stdout = %q", listed.code, listed.changes, listed.stdout)
	}
	restored := engine.run(t, "terminal", "restore", "--start-programs", "--json")
	want := []string{"POST " + terminalRestorePath + ` {"startPrograms":true}`}
	if restored.code != 0 || !slices.Equal(restored.changes, want) || !strings.Contains(restored.stdout, `"opened":1`) {
		t.Fatalf("restore: code = %d, sent %v, stdout = %q", restored.code, restored.changes, restored.stdout)
	}
}

func TestTerminalOperationsRefuseIncompleteArguments(t *testing.T) {
	for _, command := range []string{
		"terminal move 01234567",
		"terminal move 01234567 --before pelican",
		"terminal create shell --directory=",
		"terminal create ssh pelican --profile fish",
		"terminal forward 01234567 local 8080",
		"terminal forward 01234567 remote 0 mirage:80",
		"terminal forward 01234567 dynamic 1080 mirage:80",
		"terminal forward 01234567 socks 1080",
		"terminal forward 01234567 local 65536 mirage:80",
		"terminal stop-forward 01234567",
		"terminal restore --list --discard",
		"terminal restore --list --start-programs",
		"terminal conversation 01234567 --before latest",
		"terminal conversation 01234567 --before 12 --id",
		"terminal attach-image 01234567",
		"terminal programs",
		"terminal waiting 01234567",
		"terminal send 01234567 --text ls branch=main",
		"terminal send 01234567 --text ls --snippet deploy",
		"terminal send 01234567 --snippet deploy main",
		"terminal send 01234567 --snippet deploy branch=main branch=next",
	} {
		if called, err := parseInvocation(append([]string{"sshc"}, strings.Fields(command)...)); err == nil {
			t.Errorf("%s was accepted as %+v", command, called.Terminal)
		}
	}
}
