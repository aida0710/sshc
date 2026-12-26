package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"testing"

	"sshc/internal/api"
	"sshc/internal/app"
	"sshc/internal/releasecheck"
)

func endingTestSession(title string, change func(*api.TerminalSession)) api.TerminalSession {
	session := api.TerminalSession{Id: title, Kind: api.TerminalSessionKind("shell"), Title: title, State: api.TerminalSessionState("connected")}
	if change != nil {
		change(&session)
	}
	return session
}

func withProgramState(app string, state api.TerminalProgramStatusState) func(*api.TerminalSession) {
	return func(session *api.TerminalSession) {
		session.ProgramStatus = &api.TerminalProgramStatus{App: &app, State: state}
	}
}

func TestEndingSessionsPutUnfinishedProgramsFirst(t *testing.T) {
	alias := "pelican"
	var stdout strings.Builder
	writeEndingSessions(&stdout, endingSessions{running: []api.TerminalSession{
		endingTestSession("~/src", nil),
		endingTestSession("review", withProgramState("claude-code", api.TerminalProgramStatusStateDone)),
		endingTestSession("logs", func(session *api.TerminalSession) { session.Alias = &alias }),
		endingTestSession("fix the build", withProgramState("claude-code", api.TerminalProgramStatusStateWorking)),
		endingTestSession("release", withProgramState("Codex", api.TerminalProgramStatusStateBlocked)),
	}}, false)
	want := `sshc: terminals running now, which end when the engine stops (5):
  fix the build  local shell, Claude Code is working
  release        local shell, Codex is waiting for an answer
  ~/src          local shell
  review         local shell
  logs           pelican
`
	if stdout.String() != want {
		t.Fatalf("got\n%s\nwant\n%s", stdout.String(), want)
	}
}

func TestEndingSessionsUseTheNameShownInTheWebUI(t *testing.T) {
	var stdout strings.Builder
	writeEndingSessions(&stdout, endingSessions{running: []api.TerminalSession{
		endingTestSession("zsh", func(session *api.TerminalSession) {
			// プログラムが付けた名前には、ターミナルを操作する文字が入りうる。
			session.Presentation = &api.TerminalPresentation{DisplayTitle: "vim ~/src\x1b[2J"}
		}),
	}}, false)
	if output := stdout.String(); !strings.Contains(output, `vim ~/src\u001B[2J`) || strings.Contains(output, "zsh") {
		t.Fatalf("output = %q", output)
	}
}

func TestARestartListsOnlyTheTerminalsItEndsAndCountsTheShellsThatStay(t *testing.T) {
	sessions := endingSessions{
		running:       []api.TerminalSession{endingTestSession("logs", nil), endingTestSession("fix the build", nil), endingTestSession("notes", nil)},
		keptByRestart: []string{"fix the build", "notes"},
	}
	for name, expected := range map[string]struct {
		sessions endingSessions
		restarts bool
		want     string
	}{
		"a restart": {sessions: sessions, restarts: true, want: `sshc: terminals running now, which end when the engine stops (1):
  logs  local shell
sshc: local shells that stay open when the engine restarts: 2
`},
		"a restart that ends nothing": {
			sessions: endingSessions{running: sessions.running[1:], keptByRestart: sessions.keptByRestart}, restarts: true,
			want: "sshc: local shells that stay open when the engine restarts: 2\n",
		},
		"a stop": {sessions: sessions, want: `sshc: terminals running now, which end when the engine stops (3):
  logs           local shell
  fix the build  local shell
  notes          local shell
`},
		"no running terminal": {restarts: true},
	} {
		var stdout strings.Builder
		writeEndingSessions(&stdout, expected.sessions, expected.restarts)
		if stdout.String() != expected.want {
			t.Errorf("%s: got\n%s\nwant\n%s", name, stdout.String(), expected.want)
		}
	}
}

func TestTheQuestionIsAskedWithoutAListWhenTheTerminalsCannotBeRead(t *testing.T) {
	var stdout strings.Builder
	confirmed, code := confirmChange(context.Background(), changeConfirmation{
		stdout: &stdout, stderr: io.Discard, home: "/home/test",
		confirmer:      func(context.Context, string) (bool, error) { return true, nil },
		endingSessions: func(context.Context, string) (endingSessions, error) { return endingSessions{}, errEngineVaultLocked },
	})
	if !confirmed || code != 0 || stdout.String() != "" {
		t.Fatalf("confirmed=%v code=%d output=%q", confirmed, code, stdout.String())
	}
}

// endingSessionsHome は、動いているセッションと終わったセッションを1つずつ持つ engine の home を作る。keptShells が
// 空なら、残るシェルを答える操作を持たない、古い engine になる。
func endingSessionsHome(t *testing.T, keptShells string) string {
	t.Helper()
	script := &engineAPIScript{t: t, statusBody: validEngineStatus()}
	server := engineTestServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		switch request.URL.Path {
		case "/api/v1/terminal/sessions":
		case "/api/v1/terminal/kept-shells":
			if keptShells == "" {
				response.WriteHeader(http.StatusNotFound)
			}
			_, _ = io.WriteString(response, keptShells)
			return
		default:
			script.handler(response, request)
			return
		}
		_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{
			endingTestSession("running", nil),
			endingTestSession("ended", func(session *api.TerminalSession) { session.Exited = &api.TerminalExit{} }),
		}})
	}))
	t.Cleanup(server.Close)
	home := t.TempDir()
	stateDir, err := app.StateDir(home)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		t.Fatal(err)
	}
	writeTestHandoff(t, stateDir, server.URL)
	return home
}

func TestReadingEndingSessionsLeavesOutTheOnesThatAlreadyEnded(t *testing.T) {
	sessions, err := readEndingSessions(context.Background(), endingSessionsHome(t, `{"sessionIds":["running"]}`))
	if err != nil || len(sessions.running) != 1 || sessions.running[0].Title != "running" || !slices.Equal(sessions.keptByRestart, []string{"running"}) {
		t.Fatalf("sessions = %#v, %v", sessions, err)
	}
}

func TestAnEngineThatCannotSayWhichShellsStayIsReadAsKeepingNone(t *testing.T) {
	sessions, err := readEndingSessions(context.Background(), endingSessionsHome(t, ""))
	if err != nil || len(sessions.running) != 1 || len(sessions.keptByRestart) != 0 {
		t.Fatalf("sessions = %#v, %v", sessions, err)
	}
}

// engineStoppingCommands は、engine を止めうる操作のうち、進める前に確認を出すものである。
func engineStoppingCommands(yes bool, confirm actionConfirmer, read endingSessionsReader) map[string]func(io.Writer) int {
	manager := func(string) (engineServiceManager, error) { return &fakeServiceManager{state: serviceActive}, nil }
	executable := func(context.Context) (string, error) { return "/opt/sshc/bin/sshc", nil }
	status := (&fixedEngineStatus{answer: passwordlessVault}).read
	commands := map[string]func(io.Writer) int{
		"restart": func(stdout io.Writer) int {
			return runRestart(context.Background(), restartRun{
				yes: yes, environment: commandEnvironment{home: "/home/test", stdout: stdout, stderr: io.Discard},
				dependencies: restartDependencies{manager: manager, executable: executable, confirm: confirm, engineStatus: status, endingSessions: read},
			})
		},
		"update": func(stdout io.Writer) int {
			return runUpdate(context.Background(), updateRun{
				current: "v0.13.6", yes: yes, home: "/home/test", stdout: stdout, stderr: io.Discard,
				dependencies: updateDependencies{
					executable: func() (string, error) { return "/managed/sshc", nil },
					detect: func(string) (installation, error) {
						return installation{manager: managerShell, executable: "/managed/sshc"}, nil
					},
					latest: func(context.Context) (releasecheck.Release, error) {
						return releasecheck.Release{Version: "v0.14.0"}, nil
					},
					install:        func(context.Context, installation, releasecheck.Release, io.Writer, io.Writer) error { return nil },
					confirm:        confirm,
					endingSessions: read,
				},
			})
		},
	}
	for _, action := range []string{"install", "restart", "disable"} {
		commands["service "+action] = func(stdout io.Writer) int {
			return runService(context.Background(), serviceRun{
				action: action, yes: yes, home: "/home/test", stdout: stdout, stderr: io.Discard,
				dependencies: serviceDependencies{manager: manager, executable: executable, confirm: confirm, engineStatus: status, endingSessions: read},
			})
		}
	}
	return commands
}

func TestCommandsThatStopTheEngineListTheTerminalsBeforeAsking(t *testing.T) {
	var stdout strings.Builder
	shownWhenAsked := ""
	confirm := func(context.Context, string) (bool, error) {
		shownWhenAsked = stdout.String()
		return false, nil
	}
	read := func(_ context.Context, home string) (endingSessions, error) {
		if home != "/home/test" {
			t.Errorf("read the sessions of %q", home)
		}
		return endingSessions{
			running:       []api.TerminalSession{endingTestSession("fix the build", nil), endingTestSession("notes", nil)},
			keptByRestart: []string{"notes"},
		}, nil
	}
	// install は engine を先に止め、disable は止めたままにするので、どちらもシェルを残さない。
	stopsShells := map[string]bool{"service install": true, "service disable": true}
	for name, command := range engineStoppingCommands(false, confirm, read) {
		stdout.Reset()
		shownWhenAsked = ""
		if code := command(&stdout); code != 0 || !strings.Contains(shownWhenAsked, "fix the build") {
			t.Errorf("%s: code=%d shown before asking = %q", name, code, shownWhenAsked)
		}
		if listed := strings.Contains(shownWhenAsked, "notes"); listed != stopsShells[name] {
			t.Errorf("%s: the shell that a restart keeps is listed = %v: %q", name, listed, shownWhenAsked)
		}
	}
}

func TestCommandsThatSkipTheQuestionDoNotReadTheTerminals(t *testing.T) {
	read := func(context.Context, string) (endingSessions, error) {
		t.Error("the terminals were read although nobody was asked")
		return endingSessions{}, errors.New("must not read")
	}
	for name, command := range engineStoppingCommands(true, nil, read) {
		if code := command(io.Discard); code != 0 {
			t.Errorf("%s: code=%d", name, code)
		}
	}
}
