package httpserver

import (
	"context"
	"net/http"
	"testing"

	"sshc/internal/terminal"
)

const keptShellsPath = "/api/v1/terminal/kept-shells"

// holdableStarter は、エンジンが終わっても閉じない所に預けられる PTY を作る。
type holdableStarter struct{ terminal.Starter }

type holdableProcess struct{ terminal.Process }

func (holdableProcess) BorrowTerminal(func(fd uintptr) error) error { return nil }
func (holdableProcess) StopReading() error                          { return nil }

func (s holdableStarter) Start(ctx context.Context, command terminal.Command, size terminal.Size) (terminal.Process, error) {
	process, err := s.Starter.Start(ctx, command, size)
	return holdableProcess{process}, err
}

type holdingKeeper struct{}

func (holdingKeeper) Keep(string, terminal.HandoverProcess) error { return nil }
func (holdingKeeper) Forget(string)                               {}

func TestTheShellsThatStayAcrossARestartAreAnswered(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.openShell(t)
	response, body := fixture.do(t, http.MethodGet, keptShellsPath, "")
	if response.StatusCode != http.StatusOK || body != `{"sessionIds":[]}`+"\n" {
		t.Errorf("an engine that keeps no shell answered %d: %s", response.StatusCode, body)
	}

	fixture.registry.Keeper = holdingKeeper{}
	fixture.registry.Start = holdableStarter{fixture.starter}
	id, _ := fixture.openShell(t)
	response, body = fixture.do(t, http.MethodGet, keptShellsPath, "")
	if response.StatusCode != http.StatusOK || body != `{"sessionIds":["`+id+`"]}`+"\n" {
		t.Errorf("an engine that keeps the shell %s answered %d: %s", id, response.StatusCode, body)
	}
}
