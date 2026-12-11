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
	// エンジンの CLAUDE_CONFIG_DIR は、Claude Code に渡したものと違うフォルダにする。シェルのエイリアスなどで
	// Claude Code にだけ別のフォルダを渡す使い方があり、エンジンは Claude Code のプロセスのものを使う。
	t.Setenv("CLAUDE_CONFIG_DIR", t.TempDir())
	configDirectory := t.TempDir()
	shell := openConversationShell(t)
	session, engine := shell.session, shell.engine
	// 前面のプログラムを Claude Code に見立てる。エンジンは名前を見ず、そのプロセスの番号の記録があるかを見る。
	// sh は自分の番号を書いてから、同じ番号のまま sleep に置き換わる。
	processIDFile := filepath.Join(t.TempDir(), "process")
	if _, err := session.Write([]byte("CLAUDE_CONFIG_DIR='" + configDirectory + "' sh -c 'echo $$ > \"$1\"; exec sleep 60' claude '" + processIDFile + "'\n")); err != nil {
		t.Fatal(err)
	}
	processID := startedChild(t, processIDFile)

	const sessionID = "0f0e0d0c-1111-2222-3333-444455556666"
	attachedDirectory := shell.attachedDirectory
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
		return askConversation(t, shell, query)
	}

	// Claude Code でないプログラムには記録が無い。
	if status, _ := ask(""); status != http.StatusConflict {
		t.Fatalf("conversation of a program without a transcript = %d, want 409", status)
	}
	if status, _ := attach(pngHeader); status != http.StatusConflict {
		t.Fatalf("an image for a program that is not Claude Code = %d, want 409", status)
	}

	writeTestFile(t, filepath.Join(configDirectory, "sessions", strconv.Itoa(processID)+".json"), `{"pid":`+strconv.Itoa(processID)+`,"sessionId":"`+sessionID+`"}`)
	// 起動してまだ1度も発言していない Claude Code には、会話の記録が無い。会話は読めないが、画像は渡せる。
	// シェルが前面のグループを替えてから sleep の exec を終えるまでは、sleep の環境変数が空に見え、エンジンは
	// 記録のフォルダを決められない。起動し終えるのを待つ。
	beforeSpeaking, attachedBeforeSpeaking := 0, api.TerminalConversationAttachedImage{}
	testwait.ReachedWithin(foregroundProgramLimit, func() bool {
		beforeSpeaking, attachedBeforeSpeaking = attach(pngHeader)
		return beforeSpeaking == http.StatusCreated
	})
	if beforeSpeaking != http.StatusCreated || filepath.Dir(attachedBeforeSpeaking.Path) != attachedDirectory {
		t.Fatalf("an image for Claude Code that has not said anything = %d at %q, want a file in %q", beforeSpeaking, attachedBeforeSpeaking.Path, attachedDirectory)
	}
	if status, _ := ask(""); status != http.StatusConflict {
		t.Fatalf("conversation of Claude Code that has not said anything = %d, want 409", status)
	}
	writeTestFile(t, filepath.Join(configDirectory, "projects", "-work-pelican", sessionID+".jsonl"),
		`{"type":"user","uuid":"u1","message":{"content":"並び順を直して"}}`+"\n"+
			`{"type":"queue-operation","operation":"enqueue","content":"テストも足して"}`+"\n"+
			`{"type":"assistant","uuid":"a1","message":{"content":[{"type":"tool_use","id":"toolu_1","name":"Bash","input":{"command":"make test"}}]}}`+"\n")
	status, conversation := ask("")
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

	// Claude Code に渡す画像は、このマシンのファイルになり、その場所が返る。画像でない中身は書かない。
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

func TestTerminalConversationFindsClaudeCodeStartedByAWrapper(t *testing.T) {
	configDirectory := t.TempDir()
	shell := openConversationShell(t)
	// npx やラッパーのスクリプトは、Claude Code を子のプロセスとして起動して終わりを待つ。前面のグループの先頭は
	// ラッパーで、Claude Code はその中の1つのプロセスになる。
	directory := t.TempDir()
	wrapper := filepath.Join(directory, "wrapper.sh")
	writeTestFile(t, wrapper, "sh -c 'echo $$ > \"$1\"; exec sleep 60' claude \"$1\"\n")
	childFile := filepath.Join(directory, "child")
	if _, err := shell.session.Write([]byte("CLAUDE_CONFIG_DIR='" + configDirectory + "' sh '" + wrapper + "' '" + childFile + "'\n")); err != nil {
		t.Fatal(err)
	}
	child := startedChild(t, childFile)

	writeClaudeCodeSession(t, configDirectory, fakeClaudeCode{processID: child, sessionID: "0f0e0d0c-1111-2222-3333-444455556666", prompt: "ラッパーから起動した"})
	status, conversation := 0, api.TerminalConversation{}
	testwait.ReachedWithin(foregroundProgramLimit, func() bool {
		status, conversation = askConversation(t, shell, "")
		return status == http.StatusOK
	})
	if status != http.StatusOK || len(conversation.Entries) != 1 || conversation.Entries[0].Text == nil || *conversation.Entries[0].Text != "ラッパーから起動した" {
		t.Fatalf("conversation = %d: %+v", status, conversation)
	}
}

func TestTerminalConversationIsNotShownWhenTwoProgramsInTheForegroundHaveTranscripts(t *testing.T) {
	configDirectory := t.TempDir()
	shell := openConversationShell(t)
	directory := t.TempDir()
	wrapper := filepath.Join(directory, "wrapper.sh")
	writeTestFile(t, wrapper, "sh -c 'echo $$ > \"$1\"; exec sleep 60' claude \"$1\" &\nsh -c 'echo $$ > \"$1\"; exec sleep 60' claude \"$2\" &\nwait\n")
	firstFile, secondFile := filepath.Join(directory, "first"), filepath.Join(directory, "second")
	if _, err := shell.session.Write([]byte("CLAUDE_CONFIG_DIR='" + configDirectory + "' sh '" + wrapper + "' '" + firstFile + "' '" + secondFile + "'\n")); err != nil {
		t.Fatal(err)
	}
	first, second := startedChild(t, firstFile), startedChild(t, secondFile)

	writeClaudeCodeSession(t, configDirectory, fakeClaudeCode{processID: first, sessionID: "0f0e0d0c-1111-2222-3333-444455556666", prompt: "1つ目"})
	if !testwait.ReachedWithin(foregroundProgramLimit, func() bool {
		status, _ := askConversation(t, shell, "")
		return status == http.StatusOK
	}) {
		t.Fatal("the transcript of the only Claude Code in the foreground was not read")
	}
	// チャットはこのターミナルにキーを送るので、どちらの会話かを推測すると、答えが別の問いに届きうる。
	writeClaudeCodeSession(t, configDirectory, fakeClaudeCode{processID: second, sessionID: "0f0e0d0c-7777-8888-9999-aaaabbbbcccc", prompt: "2つ目"})
	if status, conversation := askConversation(t, shell, ""); status != http.StatusConflict {
		t.Fatalf("conversation with two Claude Code in the foreground = %d: %+v, want 409", status, conversation)
	}
}

// conversationShell は、本物の PTY で開いた対話のシェルと、その会話を答えるエンジンである。
type conversationShell struct {
	session           *terminal.Session
	engine            *echo.Echo
	attachedDirectory string
}

func openConversationShell(t *testing.T) conversationShell {
	t.Helper()
	shell := "/bin/sh"
	if _, err := os.Stat(shell); err != nil {
		t.Skipf("%s was not found; this machine cannot run the real pseudo-terminal check", shell)
	}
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
	engine := echo.New()
	// Claude Code に渡す画像は、ユーザーのキャッシュのフォルダに置く。テストのあいだは一時的なフォルダにする（Linux は
	// XDG_CACHE_HOME、macOS は ~/Library/Caches を見る）。
	cache := t.TempDir()
	t.Setenv("XDG_CACHE_HOME", cache)
	t.Setenv("HOME", cache)
	cache, err = os.UserCacheDir()
	if err != nil {
		t.Fatal(err)
	}
	registerTerminalRoutes(engine, TerminalHandlers{Registry: registry})
	return conversationShell{session: session, engine: engine, attachedDirectory: filepath.Join(cache, "sshc", "attached-images")}
}

func askConversation(t *testing.T, shell conversationShell, query string) (int, api.TerminalConversation) {
	t.Helper()
	response := httptest.NewRecorder()
	shell.engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/terminal/sessions/"+shell.session.ID()+"/conversation"+query, nil))
	var conversation api.TerminalConversation
	if response.Code == http.StatusOK {
		if err := json.Unmarshal(response.Body.Bytes(), &conversation); err != nil {
			t.Fatalf("conversation = %s: %v", response.Body, err)
		}
	}
	return response.Code, conversation
}

// startedChild は、子のプロセスが file に書いた自分の番号を読む。
func startedChild(t *testing.T, file string) int {
	t.Helper()
	child := 0
	if !testwait.ReachedWithin(foregroundProgramLimit, func() bool {
		written, err := os.ReadFile(file)
		if err != nil {
			return false
		}
		child, err = strconv.Atoi(strings.TrimSpace(string(written)))
		return err == nil
	}) {
		t.Fatalf("the child did not write its process number to %s", file)
	}
	return child
}

// fakeClaudeCode は、Claude Code に見立てるプロセスと、その会話である。
type fakeClaudeCode struct {
	processID int
	sessionID string
	// prompt は、会話の最初の発言である。
	prompt string
}

// writeClaudeCodeSession は、fake.processID のプロセスを、fake の会話の Claude Code に見立てる記録を書く。
func writeClaudeCodeSession(t *testing.T, configDirectory string, fake fakeClaudeCode) {
	t.Helper()
	writeTestFile(t, filepath.Join(configDirectory, "projects", "-work-pelican", fake.sessionID+".jsonl"), `{"type":"user","uuid":"u1","message":{"content":`+strconv.Quote(fake.prompt)+`}}`+"\n")
	writeTestFile(t, filepath.Join(configDirectory, "sessions", strconv.Itoa(fake.processID)+".json"), `{"pid":`+strconv.Itoa(fake.processID)+`,"sessionId":"`+fake.sessionID+`"}`)
}

func writeTestFile(t *testing.T, path string, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}
