package httpserver

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/session"
	"sshc/internal/snippets"
	"sshc/internal/terminal"
)

const terminalCommandActionTarget = "live-terminal-sessions"

// terminalCommandWriteTimeout は、Command Center が1つのセッションへ入力を書き終えるのを
// 待つ上限。入力を受け取らないセッションが1つあっても、残りの宛先へ送って結果を返せる
// ようにする。書き込みは普段ミリ秒で終わるので、遅い回線でも書き終えられる長さにしてある。
const terminalCommandWriteTimeout = 5 * time.Second

type terminalCommandTargetRequest = api.TerminalCommandTargetRequest
type terminalCommandPreviewRequest = api.TerminalCommandPreviewRequest
type terminalCommandDispatchRequest = api.TerminalCommandDispatchRequest
type terminalCommandPreviewTarget = api.TerminalCommandPreviewTarget
type terminalCommandPreviewResponse = api.TerminalCommandPreview
type terminalCommandResult = api.TerminalCommandResult
type terminalCommandStatus = api.TerminalCommandResultStatus
type terminalCommandDispatchResponse = api.TerminalCommandDispatchResponse

func terminalCommandPreviewFromDispatch(r terminalCommandDispatchRequest) terminalCommandPreviewRequest {
	return terminalCommandPreviewRequest{
		SnippetId: r.SnippetId, Command: r.Command, Keys: r.Keys, Inputs: r.Inputs, Targets: r.Targets, Submit: r.Submit,
	}
}

const (
	terminalCommandDelivered = api.TerminalCommandResultStatusDelivered
	terminalCommandFailed    = api.TerminalCommandResultStatusFailed
)

type plannedTerminalCommand struct {
	request terminalCommandTargetRequest
	target  terminal.CommandTarget
}

type terminalCommandPlan struct {
	command snippets.PreparedCommand
	// keys は、コマンドの代わりに押すキーである。コマンドを送るなら nil。
	keys           []string
	targets        []plannedTerminalCommand
	evidence       string
	reviewEvidence string
	actionEvidence string
	submit         bool
	unsafeInsert   bool
}

func (h TerminalHandlers) commandPlan(request terminalCommandPreviewRequest) (terminalCommandPlan, error) {
	if h.Snippets == nil || len(request.Targets) == 0 || len(request.Targets) > snippets.MaxTargets {
		return terminalCommandPlan{}, snippets.ErrInvalidTarget
	}
	command, err := h.preparedInput(request)
	if err != nil {
		return terminalCommandPlan{}, err
	}
	if len(command.Command) > terminal.MaxCommandBytes {
		return terminalCommandPlan{}, terminal.ErrCommandTooLarge
	}

	seenTargets := make(map[string]bool, len(request.Targets))
	seenSessions := make(map[string]bool, len(request.Targets))
	submit := true
	if request.Submit != nil {
		submit = *request.Submit
	}
	plan := terminalCommandPlan{command: command, targets: make([]plannedTerminalCommand, 0, len(request.Targets)), submit: submit}
	if request.Keys != nil {
		plan.keys = *request.Keys
	}
	if !submit && containsControlCharacter(command.Command) {
		plan.unsafeInsert = true
	}
	for _, requested := range request.Targets {
		if requested.TargetId == "" || len(requested.TargetId) > 255 || strings.TrimSpace(requested.TargetId) != requested.TargetId || strings.IndexByte(requested.TargetId, 0) >= 0 ||
			requested.SessionId == "" || len(requested.SessionId) > maxSessionIdentifier || strings.TrimSpace(requested.SessionId) != requested.SessionId || strings.IndexByte(requested.SessionId, 0) >= 0 ||
			seenTargets[requested.TargetId] || seenSessions[requested.SessionId] {
			return terminalCommandPlan{}, snippets.ErrInvalidTarget
		}
		seenTargets[requested.TargetId] = true
		seenSessions[requested.SessionId] = true
		target, err := h.Registry.CommandTarget(requested.SessionId)
		if err != nil {
			return terminalCommandPlan{}, err
		}
		plan.targets = append(plan.targets, plannedTerminalCommand{request: requested, target: target})
	}

	// タイトルは入れない。作業中の Claude Code のようにタイトルを書き換え続けるプログラムへ、送れなくなるためである。送信先が
	// 確認したときと同じ相手かは、セッションの ID、接続先、種類と、プロセスの世代で決まる。
	payload := struct {
		CommandEvidence string `json:"commandEvidence"`
		Submit          *bool  `json:"submit,omitempty"`
		Targets         []struct {
			TargetID   string `json:"targetId"`
			SessionID  string `json:"sessionId"`
			Alias      string `json:"alias"`
			Kind       string `json:"kind"`
			Generation uint64 `json:"generation"`
		} `json:"targets"`
	}{CommandEvidence: command.Evidence}
	for _, target := range plan.targets {
		payload.Targets = append(payload.Targets, struct {
			TargetID   string `json:"targetId"`
			SessionID  string `json:"sessionId"`
			Alias      string `json:"alias"`
			Kind       string `json:"kind"`
			Generation uint64 `json:"generation"`
		}{
			TargetID: target.request.TargetId, SessionID: target.target.ID, Alias: target.target.Alias,
			Kind: string(target.target.Kind), Generation: target.target.Generation,
		})
	}
	encoded, err := json.Marshal(payload)
	if err != nil {
		return terminalCommandPlan{}, err
	}
	digest := sha256.Sum256(encoded)
	plan.reviewEvidence = hex.EncodeToString(digest[:])
	payload.Submit = &submit
	encoded, err = json.Marshal(payload)
	if err != nil {
		return terminalCommandPlan{}, err
	}
	digest = sha256.Sum256(encoded)
	plan.evidence = hex.EncodeToString(digest[:])
	payload.CommandEvidence = command.ActionEvidence
	encoded, err = json.Marshal(payload)
	if err != nil {
		return terminalCommandPlan{}, err
	}
	actionDigest := sha256.Sum256(encoded)
	plan.actionEvidence = hex.EncodeToString(actionDigest[:])
	return plan, nil
}

func terminalCommandProblem(c *echo.Context, err error) error {
	switch {
	case errors.Is(err, terminal.ErrCommandTooLarge):
		return problem(c, http.StatusBadRequest, "terminal_command_too_large")
	case errors.Is(err, terminal.ErrUnknownKey):
		return problem(c, http.StatusBadRequest, "invalid_terminal_keys")
	case errors.Is(err, terminal.ErrUnsafeInsert):
		return problem(c, http.StatusBadRequest, "terminal_command_insert_unsafe")
	case errors.Is(err, snippets.ErrStepsOnlyAtStartup):
		return problem(c, http.StatusConflict, "snippet_steps_startup_only")
	case errors.Is(err, snippets.ErrInvalidSnippet), errors.Is(err, snippets.ErrInvalidVariable),
		errors.Is(err, snippets.ErrUnknownVariable), errors.Is(err, snippets.ErrMissingVariable),
		errors.Is(err, snippets.ErrMalformedTemplate), errors.Is(err, snippets.ErrUnknownSnippet),
		errors.Is(err, snippets.ErrInvalidTarget), errors.Is(err, snippets.ErrDuplicateTarget):
		return problemWith(c, http.StatusBadRequest, snippetRefusal("invalid_terminal_command", err))
	case errors.Is(err, terminal.ErrNotFound):
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	case errors.Is(err, terminal.ErrNotConnected), errors.Is(err, terminal.ErrGenerationChanged),
		errors.Is(err, terminal.ErrExactInputUnavailable):
		return problem(c, http.StatusConflict, "terminal_command_target_unavailable")
	default:
		if refusal, refused := boundaryRefusalFor(err); refused {
			return writeProblemReply(c, refusal)
		}
		return unexpectedProblem(c, "terminal_command_failed", err)
	}
}

func (h TerminalHandlers) PreviewCommand(c *echo.Context) error {
	var request terminalCommandPreviewRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	plan, err := h.commandPlan(request)
	if err != nil {
		return terminalCommandProblem(c, err)
	}
	if request.ExpectedReviewEvidence != nil &&
		(len(*request.ExpectedReviewEvidence) != sha256.Size*2 || subtle.ConstantTimeCompare([]byte(plan.reviewEvidence), []byte(*request.ExpectedReviewEvidence)) != 1) {
		return problem(c, http.StatusConflict, "terminal_command_preview_changed")
	}
	if plan.unsafeInsert {
		return terminalCommandProblem(c, terminal.ErrUnsafeInsert)
	}
	var issued api.IssueActionResponse
	if request.IssueAction == nil || *request.IssueAction {
		token, allowed, response := h.Actions.issueEvidence(c, session.ActionTerminalCommand, terminalCommandActionTarget, plan.actionEvidence)
		if !allowed {
			return response
		}
		issued = token
	}
	targets := make([]terminalCommandPreviewTarget, 0, len(plan.targets))
	for _, target := range plan.targets {
		command := plan.command.Display
		if request.RevealCommand != nil && *request.RevealCommand {
			command = plan.command.Command
		}
		targets = append(targets, terminalCommandPreviewTarget{
			TargetId: target.request.TargetId, SessionId: target.target.ID, Alias: target.target.Alias,
			Title: target.target.Title, Command: command,
		})
	}
	return c.JSON(http.StatusOK, terminalCommandPreviewResponse{
		SnippetId: plan.command.SnippetID, Evidence: plan.evidence, ReviewEvidence: plan.reviewEvidence, ActionToken: issued.Token,
		ActionExpiresAt: issued.ExpiresAt, Targets: targets,
	})
}

func (h TerminalHandlers) DispatchCommand(c *echo.Context) error {
	var request terminalCommandDispatchRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if len(request.Evidence) != sha256.Size*2 {
		return problem(c, http.StatusBadRequest, "invalid_terminal_command")
	}
	plan, err := h.commandPlan(terminalCommandPreviewFromDispatch(request))
	// スニペットの保存先を使えないのは、確認のあとの変更ではない。もう一度確認しても解消しないので、理由を分ける。
	if _, unavailable := boundaryRefusalFor(err); unavailable {
		return terminalCommandProblem(c, err)
	}
	if err != nil || subtle.ConstantTimeCompare([]byte(plan.evidence), []byte(request.Evidence)) != 1 {
		return problem(c, http.StatusConflict, "terminal_command_preview_changed")
	}
	if plan.unsafeInsert {
		return terminalCommandProblem(c, terminal.ErrUnsafeInsert)
	}
	if allowed, response := h.Actions.consumeEvidence(c, session.ActionTerminalCommand, terminalCommandActionTarget, plan.actionEvidence); !allowed {
		return response
	}

	results := make([]terminalCommandResult, 0, len(plan.targets))
	for _, planned := range plan.targets {
		result := terminalCommandResult{
			TargetId: planned.request.TargetId, SessionId: planned.target.ID,
			Alias: planned.target.Alias, Title: planned.target.Title, Status: terminalCommandDelivered,
		}
		// The shell echoes what is typed, secret variables included; the session log must not keep them.
		h.Registry.HideInLog(planned.target.ID, plan.command.Secrets)
		writeContext, cancel := context.WithTimeout(c.Request().Context(), terminalCommandWriteTimeout)
		err := h.writePlannedInput(writeContext, plan, planned.target)
		cancel()
		if err != nil {
			result.Status = terminalCommandFailed
			switch {
			case errors.Is(err, terminal.ErrNotFound):
				result.Problem = stringPointer("terminal_session_not_found")
			case errors.Is(err, terminal.ErrNotConnected), errors.Is(err, terminal.ErrGenerationChanged):
				result.Problem = stringPointer("terminal_command_target_changed")
			default:
				result.Problem = stringPointer("terminal_command_delivery_failed")
			}
		}
		results = append(results, result)
	}
	return c.JSON(http.StatusOK, terminalCommandDispatchResponse{Results: results})
}

func stringValue(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}

func stringPointer(value string) *string {
	return &value
}
