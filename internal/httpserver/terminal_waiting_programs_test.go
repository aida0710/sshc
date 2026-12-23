package httpserver

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"sshc/internal/api"
	"sshc/internal/browserauth"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

const waitingProgramsPath = "/api/v1/terminal/waiting-programs"

// "Overwrite config.toml?" を base64 で書いた、許可を待つ報告。
const askingToOverwrite = "\x1b]7501;state=blocked:kind=permission:app=make:msg=T3ZlcndyaXRlIGNvbmZpZy50b21sPw==\x1b\\"

type waitingProgramsAnswer struct {
	status int
	body   string
	listed api.TerminalWaitingPrograms
}

func (f *terminalFixture) waitingPrograms(t *testing.T, after string) waitingProgramsAnswer {
	t.Helper()
	response, body := f.do(t, http.MethodGet, waitingProgramsPath+"?after="+after, "")
	answer := waitingProgramsAnswer{status: response.StatusCode, body: body}
	if response.StatusCode == http.StatusOK {
		if err := json.Unmarshal([]byte(body), &answer.listed); err != nil {
			t.Errorf("answer = %s: %v", body, err)
		}
	}
	return answer
}

// askWaitingPrograms は、待たせる答えを別のゴルーチンで受け取る。
func (f *terminalFixture) askWaitingPrograms(t *testing.T, after string) <-chan waitingProgramsAnswer {
	t.Helper()
	answered := make(chan waitingProgramsAnswer, 1)
	go func() { answered <- f.waitingPrograms(t, after) }()
	return answered
}

func TestWaitingProgramsAreAnsweredWhenAProgramStartsToWait(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)
	before := fixture.waitingPrograms(t, "")
	if before.status != http.StatusOK || !strings.Contains(before.body, `"programs":[]`) {
		t.Fatalf("nothing waits = %d: %s", before.status, before.body)
	}

	answered := fixture.askWaitingPrograms(t, before.listed.Revision)
	fixture.starter.last().feed(askingToOverwrite)
	answer := <-answered

	if answer.status != http.StatusOK || len(answer.listed.Programs) != 1 || answer.listed.Revision == before.listed.Revision {
		t.Fatalf("one waits = %d: %s", answer.status, answer.body)
	}
	waiting := answer.listed.Programs[0]
	if waiting.SessionId != id || waiting.Status.Message == nil || *waiting.Status.Message != "Overwrite config.toml?" || waiting.Status.ChangedAt.IsZero() {
		t.Fatalf("waiting = %s", answer.body)
	}
}

func TestLockingTheVaultEndsAnAnswerThatWasHeldForWaitingPrograms(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	before := fixture.waitingPrograms(t, "")
	watchedBefore := fixture.vault.watchedTimes()
	answered := fixture.askWaitingPrograms(t, before.listed.Revision)
	testwait.Until(t, func() bool { return fixture.vault.watchedTimes() > watchedBefore })

	fixture.vault.lock()

	if answer := <-answered; answer.status != http.StatusConflict || !strings.Contains(answer.body, `"vault_locked"`) {
		t.Fatalf("locked while held = %d: %s", answer.status, answer.body)
	}
	if answer := fixture.waitingPrograms(t, ""); answer.status != http.StatusConflict {
		t.Fatalf("asked while locked = %d: %s", answer.status, answer.body)
	}
}

func TestSigningOutEndsAnAnswerThatWasHeldForWaitingPrograms(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	before := fixture.waitingPrograms(t, "")
	watchedBefore := fixture.vault.watchedTimes()
	answered := fixture.askWaitingPrograms(t, before.listed.Revision)
	testwait.Until(t, func() bool { return fixture.vault.watchedTimes() > watchedBefore })

	entrance := browserauth.Entrance{Sessions: fixture.sessions}
	if err := entrance.SignOut(fixture.signedIn.SessionID, ""); err != nil {
		t.Fatal(err)
	}

	if answer := <-answered; answer.status != http.StatusUnauthorized || !strings.Contains(answer.body, `"invalid_session"`) {
		t.Fatalf("signed out while held = %d: %s", answer.status, answer.body)
	}
}
