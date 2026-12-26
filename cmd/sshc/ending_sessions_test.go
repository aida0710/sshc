package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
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

func endingSessionsOf(sessions ...api.TerminalSession) endingSessionsReader {
	return func(context.Context, string) ([]api.TerminalSession, error) { return sessions, nil }
}

func TestEndingSessionsPutUnfinishedProgramsFirst(t *testing.T) {
	alias := "pelican"
	var stdout strings.Builder
	writeEndingSessions(context.Background(), &stdout, "/home/test", endingSessionsOf(
		endingTestSession("~/src", nil),
		endingTestSession("review", withProgramState("Claude Code", api.TerminalProgramStatusStateDone)),
		endingTestSession("logs", func(session *api.TerminalSession) { session.Alias = &alias }),
		endingTestSession("fix the build", withProgramState("Claude Code", api.TerminalProgramStatusStateWorking)),
		endingTestSession("release", withProgramState("Codex", api.TerminalProgramStatusStateBlocked)),
	))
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
	writeEndingSessions(context.Background(), &stdout, "/home/test", endingSessionsOf(
		endingTestSession("zsh", func(session *api.TerminalSession) {
			// プログラムが付けた名前には、ターミナルを操作する文字が入りうる。
			session.Presentation = &api.TerminalPresentation{DisplayTitle: "vim ~/src\x1b[2J"}
		}),
	))
	if output := stdout.String(); !strings.Contains(output, `vim ~/src\u001B[2J`) || strings.Contains(output, "zsh") {
		t.Fatalf("output = %q", output)
	}
}

func TestEndingSessionsSayNothingWhenThereIsNothingToList(t *testing.T) {
	for name, read := range map[string]endingSessionsReader{
		"no running terminal": endingSessionsOf(),
		"the engine is stopped or its vault is locked": func(context.Context, string) ([]api.TerminalSession, error) {
			return nil, errEngineVaultLocked
		},
	} {
		var stdout strings.Builder
		writeEndingSessions(context.Background(), &stdout, "/home/test", read)
		if stdout.String() != "" {
			t.Errorf("%s: %q", name, stdout.String())
		}
	}
}

func TestReadingEndingSessionsLeavesOutTheOnesThatAlreadyEnded(t *testing.T) {
	script := &engineAPIScript{t: t, statusBody: validEngineStatus()}
	server := engineTestServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.URL.Path != "/api/v1/terminal/sessions" {
			script.handler(response, request)
			return
		}
		response.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{
			endingTestSession("running", nil),
			endingTestSession("ended", func(session *api.TerminalSession) { session.Exited = &api.TerminalExit{} }),
		}})
	}))
	defer server.Close()
	home := t.TempDir()
	stateDir, err := app.StateDir(home)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		t.Fatal(err)
	}
	writeTestHandoff(t, stateDir, server.URL)

	sessions, err := readEndingSessions(context.Background(), home)
	if err != nil || len(sessions) != 1 || sessions[0].Title != "running" {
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
	read := func(_ context.Context, home string) ([]api.TerminalSession, error) {
		if home != "/home/test" {
			t.Errorf("read the sessions of %q", home)
		}
		return []api.TerminalSession{endingTestSession("fix the build", nil)}, nil
	}
	for name, command := range engineStoppingCommands(false, confirm, read) {
		stdout.Reset()
		shownWhenAsked = ""
		if code := command(&stdout); code != 0 || !strings.Contains(shownWhenAsked, "fix the build") {
			t.Errorf("%s: code=%d shown before asking = %q", name, code, shownWhenAsked)
		}
	}
}

func TestCommandsThatSkipTheQuestionDoNotReadTheTerminals(t *testing.T) {
	read := func(context.Context, string) ([]api.TerminalSession, error) {
		t.Error("the terminals were read although nobody was asked")
		return nil, errors.New("must not read")
	}
	for name, command := range engineStoppingCommands(true, nil, read) {
		if code := command(io.Discard); code != 0 {
			t.Errorf("%s: code=%d", name, code)
		}
	}
}
