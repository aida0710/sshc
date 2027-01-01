package httpserver

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"sshc/internal/api"
	"sshc/internal/terminal"
	"sshc/internal/terminalrestore"
	"sshc/internal/testwait"
)

func restoreOffer(t *testing.T, fixture *terminalFixture) api.TerminalRestoreOffer {
	t.Helper()
	response, body := fixture.do(t, http.MethodGet, "/api/v1/terminal/restore", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("offer = %d: %s", response.StatusCode, body)
	}
	var offer api.TerminalRestoreOffer
	if err := json.Unmarshal([]byte(body), &offer); err != nil {
		t.Fatal(err)
	}
	return offer
}

// 開き直しの確認は、作業フォルダを、セッションの名前と行のカードと同じく、ホームの下を ~ で始めて出す。SSH の
// セッションは記録に残した接続先のホームで、ローカルのシェルはこのマシンのユーザーのホームで縮める。記録の
// フォルダ（開き直す場所）は、縮めずに残す。
func TestTheRestoreOfferShowsFoldersUnderTheHomeWithATilde(t *testing.T) {
	home, err := os.UserHomeDir()
	if err != nil {
		t.Skip("このマシンのホームフォルダが分からない")
	}
	local := filepath.ToSlash(home) + "/src/api"
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 3, Scrollback: 1 << 12},
		terminalrestore.Session{Kind: terminal.KindSSH, Alias: "pelican", Workspace: "default", WorkingDirectory: "/config/src/api", HomeDirectory: "/config"},
		terminalrestore.Session{Kind: terminal.KindSSH, Alias: "mirage", Workspace: "default", WorkingDirectory: "/srv/www"},
		terminalrestore.Session{Kind: terminal.KindShell, Workspace: "default", WorkingDirectory: local},
	)
	offer := restoreOffer(t, fixture)
	var shown []string
	for _, session := range offer.Sessions {
		shown = append(shown, *session.WorkingDirectory)
	}
	if want := []string{"~/src/api", "/srv/www", "~/src/api"}; !slices.Equal(shown, want) {
		t.Fatalf("folders in the offer = %q, want %q", shown, want)
	}
	if kept := fixture.restore.Offer(); kept[0].WorkingDirectory != "/config/src/api" || kept[2].WorkingDirectory != local {
		t.Fatalf("the record = %+v, want the folders to open in as they were", kept)
	}
}

func TestRestoreOpensTheOfferedSessionsAndLetsGoOfWhatChanged(t *testing.T) {
	present := t.TempDir()
	missing := filepath.Join(t.TempDir(), "removed")
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 3, Scrollback: 1 << 12},
		terminalrestore.Session{Kind: terminal.KindSSH, Alias: "edge", Workspace: "default", PinnedTitle: "deploy", WorkingDirectory: "~/src"},
		terminalrestore.Session{Kind: terminal.KindShell, ShellProfile: "zsh", Workspace: "removed-workspace", WorkingDirectory: filepath.ToSlash(present)},
		terminalrestore.Session{Kind: terminal.KindShell, Workspace: "default", WorkingDirectory: filepath.ToSlash(missing)},
		terminalrestore.Session{Kind: terminal.KindSSH, Alias: "over-the-limit", Workspace: "default"},
	)
	offer := restoreOffer(t, fixture)
	if len(offer.Sessions) != 4 || offer.Sessions[0].Alias == nil || *offer.Sessions[0].Alias != "edge" ||
		offer.Sessions[0].WorkingDirectory == nil || *offer.Sessions[0].WorkingDirectory != "~/src" {
		t.Fatalf("offer = %+v", offer)
	}

	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/restore", `{"startPrograms":false}`)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("restore = %d: %s", response.StatusCode, body)
	}
	var result api.TerminalRestoreResult
	if err := json.Unmarshal([]byte(body), &result); err != nil {
		t.Fatal(err)
	}
	if result.Opened != 3 || result.Failed != 1 {
		t.Fatalf("result = %+v, want 3 opened and 1 over the limit", result)
	}

	sessions := fixture.registry.Sessions()
	if len(sessions) != 3 {
		t.Fatalf("sessions = %+v", sessions)
	}
	if ssh := sessions[0]; ssh.Alias != "edge" || ssh.Title != "deploy" || ssh.Workspace != "default" {
		t.Fatalf("ssh session = %+v", ssh)
	}
	if moved := sessions[1]; moved.Kind != terminal.KindShell || moved.Workspace != "default" || moved.ShellProfile != "default" {
		t.Fatalf("a session of a removed workspace or profile = %+v", moved)
	}
	commands := fixture.starter.opened()
	if len(commands) != 2 || commands[0].Dir != present || commands[1].Dir != "/home/tester" {
		t.Fatalf("local directories = %+v", commands)
	}
	if offer := restoreOffer(t, fixture); len(offer.Sessions) != 0 {
		t.Fatalf("the offer survived the restore: %+v", offer)
	}
}

func TestRestoreKeepsASavedNameThatHasABidirectionalControl(t *testing.T) {
	saved := "ops\u202edunlin"
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 3, Scrollback: 1 << 12},
		terminalrestore.Session{Kind: terminal.KindShell, Workspace: "default", PinnedTitle: saved},
	)
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/restore", `{"startPrograms":false}`)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("restore = %d: %s", response.StatusCode, body)
	}
	sessions := fixture.registry.Sessions()
	if len(sessions) != 1 || sessions[0].Title != saved {
		t.Fatalf("sessions = %+v, want one named %q", sessions, saved)
	}
}

func TestDecliningARestoreOpensNothingAndEndsTheOffer(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 3, Scrollback: 1 << 12},
		terminalrestore.Session{Kind: terminal.KindShell, Workspace: "default"},
	)
	response, body := fixture.do(t, http.MethodDelete, "/api/v1/terminal/restore", "")
	if response.StatusCode != http.StatusNoContent {
		t.Fatalf("decline = %d: %s", response.StatusCode, body)
	}
	if sessions := fixture.registry.Sessions(); len(sessions) != 0 {
		t.Fatalf("declining opened %+v", sessions)
	}
	if offer := restoreOffer(t, fixture); len(offer.Sessions) != 0 {
		t.Fatalf("the offer survived declining: %+v", offer)
	}
}

func TestTheSessionListNamesTheOfferUntilItIsAnswered(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 3, Scrollback: 1 << 12},
		terminalrestore.Session{Kind: terminal.KindShell, Workspace: "default"},
	)
	listedOffer := func() *string {
		t.Helper()
		response, body := fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
		if response.StatusCode != http.StatusOK {
			t.Fatalf("list = %d: %s", response.StatusCode, body)
		}
		var list api.TerminalSessionList
		if err := json.Unmarshal([]byte(body), &list); err != nil {
			t.Fatal(err)
		}
		return list.RestoreOffer
	}
	if offer := listedOffer(); offer == nil || *offer == "" {
		t.Fatal("the list does not name the waiting offer")
	}
	if response, body := fixture.do(t, http.MethodDelete, "/api/v1/terminal/restore", ""); response.StatusCode != http.StatusNoContent {
		t.Fatalf("decline = %d: %s", response.StatusCode, body)
	}
	if offer := listedOffer(); offer != nil {
		t.Fatalf("the list names the answered offer %q", *offer)
	}
}

func TestTheSessionListTellsWhereEachSessionWorks(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 2, Scrollback: 1 << 12})
	directory := t.TempDir()
	if err := os.Mkdir(filepath.Join(directory, "app"), 0o700); err != nil {
		t.Fatal(err)
	}
	fixture.openShell(t)
	reported := filepath.ToSlash(filepath.Join(directory, "app"))
	if !strings.HasPrefix(reported, "/") {
		// OSC 7 writes a Windows drive path as file://host/C:/...
		reported = "/" + reported
	}
	fixture.starter.last().feed("\x1b]7;file://edge" + reported + "\a")
	var listed api.TerminalSessionList
	testwait.Until(t, func() bool {
		_, body := fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
		if err := json.Unmarshal([]byte(body), &listed); err != nil {
			t.Fatal(err)
		}
		return len(listed.Sessions) == 1 && listed.Sessions[0].WorkingDirectory != nil
	})
	session := listed.Sessions[0]
	if filepath.FromSlash(*session.WorkingDirectory) != filepath.Join(directory, "app") || session.ShellProfileId == nil || *session.ShellProfileId != "default" {
		t.Fatalf("listed session = %+v", session)
	}
}

// claudeCodeInDunlin は、前のエンジンで Claude Code が `--model opus` を付けて会話を続けていたセッションである。
var claudeCodeInDunlin = terminalrestore.Session{
	Kind: terminal.KindSSH, Alias: "dunlin", Workspace: "default", WorkingDirectory: "~/src",
	ResumeProgram: "claude-code", ResumeConversation: "0f0e0d0c-1111-2222-3333-444455556666", ResumeFlags: "--model opus",
}

func TestTheOfferNamesClaudeCodeOnlyWhileTheSettingLetsItStartAgain(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 3, Scrollback: 1 << 12}, claudeCodeInDunlin)
	if program := restoreOffer(t, fixture).Sessions[0].Program; program != nil {
		t.Fatalf("program = %q with the setting off", *program)
	}
	fixture.restartPrograms.Store(true)
	if program := restoreOffer(t, fixture).Sessions[0].Program; program == nil || *program != "Claude Code" {
		t.Fatalf("program = %v, want Claude Code", program)
	}
}

func TestRestoringWithProgramsStartsClaudeCodeAgainInItsConversation(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 3, Scrollback: 1 << 12}, claudeCodeInDunlin)
	fixture.restartPrograms.Store(true)
	if response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/restore", `{"startPrograms":true}`); response.StatusCode != http.StatusOK {
		t.Fatalf("restore = %d: %s", response.StatusCode, body)
	}
	// 作業フォルダへ移ってから、同じ会話で起動する。
	want := "cd -- ~/'src'\rclaude --resume 0f0e0d0c-1111-2222-3333-444455556666 --model opus\r"
	shell := fixture.sshProcess(0)
	testwait.Until(t, func() bool { return shell.keystrokes() == want })
}

func TestRestoringWithoutProgramsLeavesTheShellAtItsPrompt(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 3, Scrollback: 1 << 12}, claudeCodeInDunlin)
	fixture.restartPrograms.Store(true)
	if response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/restore", `{"startPrograms":false}`); response.StatusCode != http.StatusOK {
		t.Fatalf("restore = %d: %s", response.StatusCode, body)
	}
	// 起動し直さないセッションは、前と同じく、打ち込むコマンドを案内する。
	testwait.Until(t, func() bool {
		sessions := fixture.registry.Sessions()
		return len(sessions) == 1 && sessions[0].Resume != nil
	})
	if typed := fixture.sshProcess(0).keystrokes(); strings.Contains(typed, "claude") {
		t.Errorf("typed %q", typed)
	}
}

// sshProcess は、index 番目に開いた SSH の接続のシェルである。
func (f *terminalFixture) sshProcess(index int) *scriptedPTY {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	return f.ssh[index]
}
