package httpserver

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/application"
	"sshc/internal/session"
	"sshc/internal/snippets"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

type commandRepository struct {
	mutex   sync.Mutex
	library snippets.Library
}

func (r *commandRepository) Load() (snippets.Library, error) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	return r.library, nil
}

func (r *commandRepository) Save(library snippets.Library) error {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	r.library = library
	return nil
}

func (r *commandRepository) Mutate(mutation func(*snippets.Library) error) error {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	return mutation(&r.library)
}

func newTerminalCommandServer(t *testing.T) (*echo.Echo, session.Credentials, *terminal.Registry, *scriptedPTY, *snippets.Service) {
	t.Helper()
	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x4d}, 8192)))
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := manager.BootstrapForSession(bootstrap, "")
	if err != nil {
		t.Fatal(err)
	}
	process := newScriptedPTY()
	registry := &terminal.Registry{Limits: func() terminal.Limits {
		return terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12}
	}}
	opened, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "production", Title: "Production shell",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	if opened.ID() == "" {
		t.Fatal("empty terminal session ID")
	}
	service := snippets.NewService(snippets.Options{Repository: &commandRepository{}})
	actions := ActionHandlers{Sessions: manager}
	engine := echo.New()
	engine.Use((Security{
		ExpectedHost: keyTestHost, ExpectedOrigin: "http://" + keyTestHost,
		Sessions: manager, WatchLock: neverLocked,
	}).Middleware)
	registerTerminalRoutes(engine, TerminalHandlers{
		Registry: registry, Tickets: &terminal.Tickets{}, Snippets: service, Actions: actions,
		ExpectedOrigin: "http://" + keyTestHost,
	})
	t.Cleanup(func() {
		registry.BeginShutdown()
		_ = registry.Wait()
	})
	return engine, credentials, registry, process, service
}

func TestTerminalCommandPreviewAndDispatchUseTheExistingPTY(t *testing.T) {
	engine, credentials, registry, process, _ := newTerminalCommandServer(t)
	views := registry.Sessions()
	request := terminalCommandPreviewRequest{
		Command: stringPointer("pwd"), Inputs: map[string]string{},
		Targets: []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: views[0].ID}},
	}
	previewResponse := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	if previewResponse.Code != http.StatusOK {
		t.Fatalf("preview = %d: %s", previewResponse.Code, previewResponse.Body.String())
	}
	var preview terminalCommandPreviewResponse
	if err := json.Unmarshal(previewResponse.Body.Bytes(), &preview); err != nil {
		t.Fatal(err)
	}
	if len(preview.Targets) != 1 || preview.Targets[0].SessionId != views[0].ID || preview.Targets[0].Command != "pwd" {
		t.Fatalf("preview = %#v", preview)
	}
	dispatch := terminalCommandDispatchRequest{
		Command: request.Command, Inputs: request.Inputs, Targets: request.Targets, Evidence: preview.Evidence,
	}
	dispatched := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands", mustMarshal(t, dispatch), preview.ActionToken)
	if dispatched.Code != http.StatusOK {
		t.Fatalf("dispatch = %d: %s", dispatched.Code, dispatched.Body.String())
	}
	var result terminalCommandDispatchResponse
	if err := json.Unmarshal(dispatched.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Results) != 1 || result.Results[0].Status != terminalCommandDelivered {
		t.Fatalf("result = %#v", result)
	}
	if got := process.keystrokes(); got != "pwd\r" {
		t.Fatalf("existing PTY input = %q", got)
	}

	replayed := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands", mustMarshal(t, dispatch), preview.ActionToken)
	if replayed.Code != http.StatusForbidden {
		t.Fatalf("replayed token = %d, want 403", replayed.Code)
	}
	if got := process.keystrokes(); got != "pwd\r" {
		t.Fatalf("replay wrote %q", got)
	}
}

func TestTerminalCommandInsertIsBoundToTheExactGenerationWithoutSubmitting(t *testing.T) {
	engine, credentials, registry, process, _ := newTerminalCommandServer(t)
	view := registry.Sessions()[0]
	submit := false
	request := terminalCommandPreviewRequest{
		Command: stringPointer("printf ready"), Inputs: map[string]string{}, Submit: &submit,
		Targets: []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: view.ID}},
	}
	response := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	if response.Code != http.StatusOK {
		t.Fatalf("preview = %d: %s", response.Code, response.Body.String())
	}
	var preview terminalCommandPreviewResponse
	if err := json.Unmarshal(response.Body.Bytes(), &preview); err != nil {
		t.Fatal(err)
	}
	dispatch := terminalCommandDispatchRequest{
		Command: request.Command, Inputs: request.Inputs, Targets: request.Targets,
		Submit: request.Submit, Evidence: preview.Evidence,
	}
	result := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands", mustMarshal(t, dispatch), preview.ActionToken)
	if result.Code != http.StatusOK {
		t.Fatalf("dispatch = %d: %s", result.Code, result.Body.String())
	}
	if got := process.keystrokes(); got != "printf ready" {
		t.Fatalf("inserted input = %q", got)
	}
}

func TestTerminalCommandInsertRefusesControlInput(t *testing.T) {
	engine, credentials, registry, process, _ := newTerminalCommandServer(t)
	view := registry.Sessions()[0]
	submit := false
	request := terminalCommandPreviewRequest{
		Command: stringPointer("printf first\nprintf second"), Inputs: map[string]string{}, Submit: &submit,
		Targets: []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: view.ID}},
	}
	response := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	if response.Code != http.StatusBadRequest || problemCode(t, response.Body.Bytes()) != "terminal_command_insert_unsafe" {
		t.Fatalf("unsafe insert = %d: %s", response.Code, response.Body.String())
	}
	if got := process.keystrokes(); got != "" {
		t.Fatalf("unsafe insert wrote %q", got)
	}
}

func TestTerminalCommandPreviewAndDispatchIncludeLocalShells(t *testing.T) {
	engine, credentials, registry, sshProcess, _ := newTerminalCommandServer(t)
	localProcess := newScriptedPTY()
	local, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "zsh",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return localProcess, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	sshID := registry.Sessions()[0].ID
	request := terminalCommandPreviewRequest{
		Command: stringPointer("pwd"), Inputs: map[string]string{},
		Targets: []terminalCommandTargetRequest{
			{TargetId: "remote-pane", SessionId: sshID},
			{TargetId: "local-pane", SessionId: local.ID()},
		},
	}
	response := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	if response.Code != http.StatusOK {
		t.Fatalf("preview = %d: %s", response.Code, response.Body.String())
	}
	var preview terminalCommandPreviewResponse
	if err := json.Unmarshal(response.Body.Bytes(), &preview); err != nil {
		t.Fatal(err)
	}
	if len(preview.Targets) != 2 || preview.Targets[1].Alias != "localhost" || preview.Targets[1].Title != "zsh" {
		t.Fatalf("preview targets = %#v", preview.Targets)
	}
	dispatch := terminalCommandDispatchRequest{
		Command: request.Command, Inputs: request.Inputs, Targets: request.Targets, Evidence: preview.Evidence,
	}
	dispatched := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands", mustMarshal(t, dispatch), preview.ActionToken)
	if dispatched.Code != http.StatusOK {
		t.Fatalf("dispatch = %d: %s", dispatched.Code, dispatched.Body.String())
	}
	if sshProcess.keystrokes() != "pwd\r" || localProcess.keystrokes() != "pwd\r" {
		t.Fatalf("inputs: ssh=%q local=%q", sshProcess.keystrokes(), localProcess.keystrokes())
	}
}

func TestTerminalCommandRefusesChangedPreviewAndRedactsSecretUnlessExplicitlyRevealed(t *testing.T) {
	engine, credentials, registry, process, service := newTerminalCommandServer(t)
	sessionID := registry.Sessions()[0].ID
	request := terminalCommandPreviewRequest{
		Command: stringPointer("pwd"), Inputs: map[string]string{},
		Targets: []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: sessionID}},
	}
	response := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	var preview terminalCommandPreviewResponse
	if err := json.Unmarshal(response.Body.Bytes(), &preview); err != nil {
		t.Fatal(err)
	}
	changed := terminalCommandDispatchRequest{
		Command: stringPointer("whoami"), Inputs: request.Inputs, Targets: request.Targets, Evidence: preview.Evidence,
	}
	rejected := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands", mustMarshal(t, changed), preview.ActionToken)
	if rejected.Code != http.StatusConflict || problemCode(t, rejected.Body.Bytes()) != "terminal_command_preview_changed" {
		t.Fatalf("changed preview = %d: %s", rejected.Code, rejected.Body.String())
	}
	if got := process.keystrokes(); got != "" {
		t.Fatalf("changed preview wrote %q", got)
	}

	snippet, err := service.Create(snippets.Draft{
		Name: "Secret", Command: "deploy --token={{token}}",
		Variables: []snippets.Variable{{Name: "token", Type: snippets.VariableSecret, Required: true}},
	})
	if err != nil {
		t.Fatal(err)
	}
	secretRequest := terminalCommandPreviewRequest{
		SnippetId: stringPointer(snippet.ID), Inputs: map[string]string{"token": "top-secret"}, Targets: request.Targets,
	}
	issueAction := false
	secretRequest.IssueAction = &issueAction
	secret := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, secretRequest), "")
	if secret.Code != http.StatusOK || strings.Contains(secret.Body.String(), "top-secret") ||
		!strings.Contains(secret.Body.String(), "[secret]") || process.keystrokes() != "" {
		t.Fatalf("secret preview = %d: %s", secret.Code, secret.Body.String())
	}
	var passive terminalCommandPreviewResponse
	if err := json.Unmarshal(secret.Body.Bytes(), &passive); err != nil {
		t.Fatal(err)
	}
	if passive.ActionToken != "" || passive.ActionExpiresAt != "" {
		t.Fatal("passive preview unexpectedly allocated an action token")
	}
	reveal := true
	secretRequest.RevealCommand = &reveal
	revealed := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, secretRequest), "")
	if revealed.Code != http.StatusOK || !strings.Contains(revealed.Body.String(), "top-secret") {
		t.Fatalf("revealed secret preview = %d: %s", revealed.Code, revealed.Body.String())
	}
}

func TestTerminalCommandRefusesAnActionWhenTheDisplayedPreviewChanged(t *testing.T) {
	engine, credentials, registry, process, service := newTerminalCommandServer(t)
	snippet, err := service.Create(snippets.Draft{Name: "Status", Command: "systemctl status sshd"})
	if err != nil {
		t.Fatal(err)
	}
	issueAction := false
	request := terminalCommandPreviewRequest{
		SnippetId: stringPointer(snippet.ID), Inputs: map[string]string{}, IssueAction: &issueAction,
		Targets: []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: registry.Sessions()[0].ID}},
	}
	response := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	if response.Code != http.StatusOK {
		t.Fatalf("passive preview = %d: %s", response.Code, response.Body.String())
	}
	var passive terminalCommandPreviewResponse
	if err := json.Unmarshal(response.Body.Bytes(), &passive); err != nil {
		t.Fatal(err)
	}
	if passive.ReviewEvidence == "" {
		t.Fatal("passive preview has no review evidence")
	}
	if _, err := service.Update(snippet.ID, snippets.Draft{Name: "Status", Command: "curl https://example.invalid"}); err != nil {
		t.Fatal(err)
	}
	request.IssueAction = nil
	request.ExpectedReviewEvidence = &passive.ReviewEvidence
	rejected := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	if rejected.Code != http.StatusConflict || problemCode(t, rejected.Body.Bytes()) != "terminal_command_preview_changed" {
		t.Fatalf("changed review = %d: %s", rejected.Code, rejected.Body.String())
	}
	if got := process.keystrokes(); got != "" {
		t.Fatalf("changed review wrote %q", got)
	}
}

// terminalCommandClient は、コマンドの送信を頼む、ログイン済みのブラウザの代わりである。
type terminalCommandClient struct {
	engine      *echo.Echo
	credentials session.Credentials
}

// preview は、request の確認を求め、答えを返す。確認できなければテストを失敗させる。
func (client terminalCommandClient) preview(t *testing.T, request terminalCommandPreviewRequest) terminalCommandPreviewResponse {
	t.Helper()
	response := sendKeyRequest(t, client.engine, client.credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	if response.Code != http.StatusOK {
		t.Fatalf("preview = %d: %s", response.Code, response.Body.String())
	}
	var preview terminalCommandPreviewResponse
	if err := json.Unmarshal(response.Body.Bytes(), &preview); err != nil {
		t.Fatal(err)
	}
	return preview
}

// 作業中の Claude Code は、タイトルを書き換え続ける。送信先は変わっていないので、確認したコマンドを送れる。
func TestTerminalCommandIsSentWhenOnlyTheTitleChangedAfterThePreview(t *testing.T) {
	engine, credentials, registry, process, _ := newTerminalCommandServer(t)
	client := terminalCommandClient{engine: engine, credentials: credentials}
	changeTitle := func(title string) {
		process.feed("\x1b]0;" + title + "\a")
		testwait.Until(t, func() bool { return registry.Sessions()[0].Title == title })
	}
	changeTitle("⠐ task")
	passive := false
	request := terminalCommandPreviewRequest{
		Command: stringPointer("pwd"), Inputs: map[string]string{}, IssueAction: &passive,
		Targets: []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: registry.Sessions()[0].ID}},
	}
	reviewed := client.preview(t, request)

	changeTitle("⠂ task")
	request.IssueAction = nil
	request.ExpectedReviewEvidence = &reviewed.ReviewEvidence
	confirmed := client.preview(t, request)
	if confirmed.Targets[0].Title != "⠂ task" {
		t.Fatalf("previewed title = %q, want the current one", confirmed.Targets[0].Title)
	}

	changeTitle("✳ task")
	dispatched := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/terminal/commands",
		mustMarshal(t, terminalCommandDispatchRequest{
			Command: request.Command, Inputs: request.Inputs, Targets: request.Targets, Evidence: confirmed.Evidence,
		}), confirmed.ActionToken)
	if dispatched.Code != http.StatusOK {
		t.Fatalf("dispatch = %d: %s", dispatched.Code, dispatched.Body.String())
	}
	if got := process.keystrokes(); got != "pwd\r" {
		t.Fatalf("input = %q", got)
	}
}

func TestTerminalCommandIsRefusedWhenTheSessionReconnectedAfterThePreview(t *testing.T) {
	engine, credentials, registry, _, _ := newTerminalCommandServer(t)
	client := terminalCommandClient{engine: engine, credentials: credentials}
	previewed, reconnected := newScriptedPTY(), newScriptedPTY()
	opening := make(chan *scriptedPTY, 2)
	opening <- previewed
	opening <- reconnected
	opened, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "pelican", Title: "pelican",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return <-opening, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	request := terminalCommandPreviewRequest{
		Command: stringPointer("pwd"), Inputs: map[string]string{},
		Targets: []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: opened.ID()}},
	}
	preview := client.preview(t, request)

	previewed.exit(terminal.ExitInfo{Code: 0})
	testwait.Until(t, func() bool { return !opened.Live() })
	if _, err := registry.Reconnect(context.Background(), opened.ID()); err != nil {
		t.Fatal(err)
	}
	refused := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/terminal/commands",
		mustMarshal(t, terminalCommandDispatchRequest{
			Command: request.Command, Inputs: request.Inputs, Targets: request.Targets, Evidence: preview.Evidence,
		}), preview.ActionToken)
	if refused.Code != http.StatusConflict || problemCode(t, refused.Body.Bytes()) != "terminal_command_preview_changed" {
		t.Fatalf("dispatch after a reconnect = %d: %s", refused.Code, refused.Body.String())
	}
	if got := reconnected.keystrokes(); got != "" {
		t.Fatalf("the new shell received %q", got)
	}
}

func TestTerminalCommandPreviewIncludesASessionOnADestinationThatWasNotSaved(t *testing.T) {
	engine, credentials, registry, _, _ := newTerminalCommandServer(t)
	opened, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "deploy@10.0.0.5:2222", Title: "deploy@10.0.0.5:2222",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return newScriptedPTY(), nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	request := terminalCommandPreviewRequest{
		Command: stringPointer("pwd"), Inputs: map[string]string{},
		Targets: []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: opened.ID()}},
	}
	response := sendKeyRequest(t, engine, credentials, http.MethodPost,
		"/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
	if response.Code != http.StatusOK {
		t.Fatalf("preview = %d: %s", response.Code, response.Body.String())
	}
	var preview terminalCommandPreviewResponse
	if err := json.Unmarshal(response.Body.Bytes(), &preview); err != nil {
		t.Fatal(err)
	}
	if len(preview.Targets) != 1 || preview.Targets[0].Alias != "deploy@10.0.0.5:2222" {
		t.Fatalf("preview = %#v", preview)
	}
}

// unavailableSnippets は、保存先を使えないスニペットの Repository である。
type unavailableSnippets struct{ failure error }

func (r unavailableSnippets) Load() (snippets.Library, error) { return snippets.Library{}, r.failure }

func (r unavailableSnippets) Save(snippets.Library) error { return r.failure }

func (r unavailableSnippets) Mutate(func(*snippets.Library) error) error { return r.failure }

func TestCommandsSayThatAnInterruptedChangeKeepsSnippetsFromBeingRead(t *testing.T) {
	handlers := TerminalHandlers{Snippets: snippets.NewService(snippets.Options{
		Repository: unavailableSnippets{failure: application.ErrPendingTransaction},
	})}
	targets := []terminalCommandTargetRequest{{TargetId: "pane-a", SessionId: "session-a"}}
	engine := echo.New()
	engine.POST("/preview", handlers.PreviewCommand)
	engine.POST("/dispatch", handlers.DispatchCommand)
	for path, request := range map[string]any{
		"/preview": terminalCommandPreviewRequest{
			SnippetId: stringPointer("uptime"), Inputs: map[string]string{}, Targets: targets,
		},
		"/dispatch": terminalCommandDispatchRequest{
			SnippetId: stringPointer("uptime"), Inputs: map[string]string{}, Targets: targets,
			Evidence: strings.Repeat("0", sha256.Size*2),
		},
	} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, path, bytes.NewReader(mustMarshal(t, request))))
		if recorder.Code != http.StatusConflict || problemCode(t, recorder.Body.Bytes()) != "workspace_pending_transaction" {
			t.Errorf("%s = %d: %s", path, recorder.Code, recorder.Body.String())
		}
	}
}
