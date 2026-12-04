//go:build linux || darwin

package httpserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// foregroundProgramLimit は、対話のシェルがコマンドを前面に出すまで待つ長さである。本物のシェルを起動する
// ので、混んだ CI でも足りる長さにする。
const foregroundProgramLimit = 20 * time.Second

// pngHeader は、PNG と見分けられる中身の始まりである。
const pngHeader = "\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"

func TestTerminalConversationIsTheTranscriptOfTheProgramInTheForeground(t *testing.T) {
	shell := "/bin/sh"
	if _, err := os.Stat(shell); err != nil {
		t.Skipf("%s was not found; this machine cannot run the real pseudo-terminal check", shell)
	}
	// エンジンの CLAUDE_CONFIG_DIR は、Claude Code に渡したものと違うフォルダにする。シェルのエイリアスなどで
	// Claude Code にだけ別のフォルダを渡す使い方があり、エンジンは Claude Code のプロセスのものを使う。
	t.Setenv("CLAUDE_CONFIG_DIR", t.TempDir())
	configDirectory := t.TempDir()
	registry := &terminal.Registry{
		Start:  terminal.NewStarter(),
		Limits: func() terminal.Limits { return terminal.Limits{MaxSessions: 2, Scrollback: 16 << 10} },
	}
	t.Cleanup(func() {
		registry.ForceClose()
		_ = registry.Wait()
	})
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "sh",
		Size:    terminal.Size{Cols: 80, Rows: 24},
		Command: terminal.Command{Path: shell, Dir: "/", Arguments: []string{"-i"}},
	})
	if err != nil {
		t.Fatalf("Open() = %v", err)
	}
	// 前面のプログラムを Claude Code に見立てる。エンジンは名前を見ず、そのプロセスの番号の記録があるかを見る。
	if _, err := session.Write([]byte("CLAUDE_CONFIG_DIR='" + configDirectory + "' sleep 60\n")); err != nil {
		t.Fatal(err)
	}
	processID := 0
	if !testwait.ReachedWithin(foregroundProgramLimit, func() bool {
		running := false
		processID, running = session.ForegroundProcess()
		return running
	}) {
		t.Fatal("the shell did not put its command in the foreground")
	}

	const sessionID = "0f0e0d0c-1111-2222-3333-444455556666"
	write := func(path string, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	engine := echo.New()
	attachedDirectory := filepath.Join(t.TempDir(), "attached")
	registerTerminalRoutes(engine, TerminalHandlers{
		Registry:               registry,
		AttachedImageDirectory: func() (string, error) { return attachedDirectory, nil },
	})
	attach := func(contents string) (int, api.TerminalConversationAttachedImage) {
		t.Helper()
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodPost, "/api/v1/terminal/sessions/"+session.ID()+"/conversation/images", strings.NewReader(contents)))
		var attached api.TerminalConversationAttachedImage
		if response.Code == http.StatusCreated {
			if err := json.Unmarshal(response.Body.Bytes(), &attached); err != nil {
				t.Fatalf("attached image = %s: %v", response.Body, err)
			}
		}
		return response.Code, attached
	}
	ask := func(query string) (int, api.TerminalConversation) {
		t.Helper()
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/terminal/sessions/"+session.ID()+"/conversation"+query, nil))
		var conversation api.TerminalConversation
		if response.Code == http.StatusOK {
			if err := json.Unmarshal(response.Body.Bytes(), &conversation); err != nil {
				t.Fatalf("conversation = %s: %v", response.Body, err)
			}
		}
		return response.Code, conversation
	}

	// Claude Code でないプログラムには記録が無い。
	if status, _ := ask(""); status != http.StatusConflict {
		t.Fatalf("conversation of a program without a transcript = %d, want 409", status)
	}
	if status, _ := attach(pngHeader); status != http.StatusConflict {
		t.Fatalf("an image for a program that is not Claude Code = %d, want 409", status)
	}

	write(filepath.Join(configDirectory, "sessions", strconv.Itoa(processID)+".json"), `{"pid":`+strconv.Itoa(processID)+`,"sessionId":"`+sessionID+`"}`)
	write(filepath.Join(configDirectory, "projects", "-work-pelican", sessionID+".jsonl"),
		`{"type":"user","uuid":"u1","message":{"content":"並び順を直して"}}`+"\n"+
			`{"type":"queue-operation","operation":"enqueue","content":"テストも足して"}`+"\n"+
			`{"type":"assistant","uuid":"a1","message":{"content":[{"type":"tool_use","id":"toolu_1","name":"Bash","input":{"command":"make test"}}]}}`+"\n")
	// シェルが前面のグループを替えてから sleep の exec を終えるまでは、sleep の環境変数が空に見え、エンジンは
	// 記録のフォルダを決められない。起動し終えるのを待つ。
	status, conversation := 0, api.TerminalConversation{}
	testwait.ReachedWithin(foregroundProgramLimit, func() bool {
		status, conversation = ask("")
		return status == http.StatusOK
	})
	if status != http.StatusOK || len(conversation.Entries) != 2 {
		t.Fatalf("conversation = %d: %+v", status, conversation)
	}
	if said := conversation.Entries[0]; said.Kind != api.Prompt || said.Text == nil || *said.Text != "並び順を直して" {
		t.Fatalf("first entry = %+v", said)
	}
	if call := conversation.Entries[1].Tool; call == nil || call.Name != "Bash" || call.Summary != "make test" || call.State != api.Pending {
		t.Fatalf("second entry = %+v", conversation.Entries[1])
	}
	if len(conversation.Queued) != 1 || conversation.Queued[0] != "テストも足して" {
		t.Fatalf("queued = %v", conversation.Queued)
	}
	image := httptest.NewRecorder()
	engine.ServeHTTP(image, httptest.NewRequest(http.MethodGet, "/api/v1/terminal/sessions/"+session.ID()+"/conversation/images/0-9", nil))
	if image.Code != http.StatusNotFound {
		t.Fatalf("an image that is not in the transcript = %d: %s, want 404", image.Code, image.Body)
	}
	if status, _ := ask("?before=not-a-position"); status != http.StatusBadRequest {
		t.Fatalf("a cursor that is not a position = %d, want 400", status)
	}

	// チャットから送る画像は、このマシンのファイルになり、その場所が返る。画像でない中身は書かない。
	status, attached := attach(pngHeader)
	if status != http.StatusCreated || filepath.Dir(attached.Path) != attachedDirectory {
		t.Fatalf("attached image = %d at %q, want a file in %q", status, attached.Path, attachedDirectory)
	}
	if written, err := os.ReadFile(attached.Path); err != nil || string(written) != pngHeader {
		t.Fatalf("the attached file = %q, %v", written, err)
	}
	if status, _ := attach("#!/bin/sh\n"); status != http.StatusBadRequest {
		t.Fatalf("contents that are not an image = %d, want 400", status)
	}

	// 画面が持っている revision のままなら、項目を送り直さない。
	status, again := ask("?revision=" + conversation.Revision)
	if status != http.StatusOK || !again.Unchanged || len(again.Entries) != 0 || again.Revision != conversation.Revision {
		t.Fatalf("conversation at the revision already shown = %d: %+v", status, again)
	}
}
