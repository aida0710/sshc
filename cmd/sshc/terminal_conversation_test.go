package main

import (
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"sshc/internal/api"
	"sshc/internal/httpserver"
)

func TestTerminalConversationPrintsWhatWasSaidWithoutControlSequences(t *testing.T) {
	prompt, reply, cursor := "直して\n\x1b]0;x\x07", "直しました", "4096"
	engine := terminalsInTwoWorkspaces()
	engine.answers = map[string]any{
		"GET /api/v1/terminal/sessions/" + terminalTestID + "/conversation": api.TerminalConversation{
			Revision: "r1", Earlier: true, Cursor: &cursor, Queued: []string{"次も"},
			Entries: []api.TerminalConversationEntry{
				{Id: "1", Kind: "prompt", Text: &prompt},
				{Id: "2", Kind: "tool", Tool: &api.TerminalConversationToolCall{Name: "Bash", Summary: "make test", State: "finished"}},
				{Id: "3", Kind: "reply", Text: &reply},
			},
		},
	}
	run := engine.run(t, "terminal", "conversation", "self")
	want := "Earlier entries: --before 4096\n\nprompt:\n  直して\n  \\u001B]0;x\\u0007\n\n[Bash] make test (finished)\n\nreply:\n  直しました\n\nqueued:\n  次も\n\n"
	if run.code != 0 || run.stdout != want {
		t.Fatalf("code = %d, stderr = %q\nstdout = %q\nwant     %q", run.code, run.stderr, run.stdout, want)
	}
}

func TestAttachingAnImageSendsTheFileAndPrintsWhereItWasWritten(t *testing.T) {
	image := filepath.Join(t.TempDir(), "screenshot.png")
	if err := os.WriteFile(image, []byte("\x89PNG image"), 0o600); err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/terminal/sessions/" + terminalTestID + "/conversation/images"
	engine := terminalsInTwoWorkspaces()
	engine.answers = map[string]any{"POST " + path: api.TerminalConversationAttachedImage{Path: "/tmp/image.png"}}
	run := engine.run(t, "terminal", "attach-image", "self", image)
	if run.code != 0 || run.stdout != "/tmp/image.png\n" || !slices.Equal(run.changes, []string{http.MethodPost + " " + path + " \x89PNG image"}) {
		t.Fatalf("code = %d, stdout = %q, stderr = %q, sent %q", run.code, run.stdout, run.stderr, run.changes)
	}
}

func TestAnImageThatCannotBeSentIsRefusedBeforeItLeavesThisMachine(t *testing.T) {
	directory := t.TempDir()
	tooLarge := filepath.Join(directory, "large.png")
	if err := os.WriteFile(tooLarge, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.Truncate(tooLarge, httpserver.MaxConversationImageBodyCeiling+1); err != nil {
		t.Fatal(err)
	}
	for image, kind := range map[string]string{
		filepath.Join(directory, "missing.png"): "terminal_image_unreadable",
		directory:                               "terminal_image_unreadable",
		tooLarge:                                "terminal_image_too_large",
	} {
		run := terminalsInTwoWorkspaces().run(t, "terminal", "attach-image", "self", image, "--json")
		if run.code == 0 || len(run.changes) != 0 || !strings.Contains(run.stdout, kind) {
			t.Errorf("%s: code = %d, stdout = %q, sent %d requests; want %s", image, run.code, run.stdout, len(run.changes), kind)
		}
	}
}
