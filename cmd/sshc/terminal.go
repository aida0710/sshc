package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"
	"unicode"

	"sshc/internal/api"
)

type terminalControlWire struct {
	Session    api.TerminalSession   `json:"session"`
	Generation uint64                `json:"generation"`
	State      string                `json:"state"`
	Cursor     terminalControlCursor `json:"cursor"`
	Output     string                `json:"output"`
}

// terminalControlCursor は、engine が返した出力の範囲である。
type terminalControlCursor struct {
	Requested uint64 `json:"requested"`
	Start     uint64 `json:"start"`
	Next      uint64 `json:"next"`
	End       uint64 `json:"end"`
	Truncated bool   `json:"truncated"`
}

// maxTerminalSessionIDLength は、engine の応答に載るセッション ID の長さの上限である。
// engine がパスで受け取る識別子の上限（internal/httpserver の maxSessionIdentifier）と
// 同じにする。これより長い ID はどの操作にも使えないので、壊れた応答とみなす。
const maxTerminalSessionIDLength = 64

var (
	errTerminalSessionNotFound    = errors.New("terminal session was not found")
	errTerminalSelectorAmbiguous  = errors.New("terminal session ID prefix is ambiguous")
	errTerminalSelfUnknown        = errors.New("this command does not run in a terminal of the running engine")
	errTerminalImageUnreadable    = errors.New("terminal image file cannot be read")
	errTerminalImageTooLarge      = errors.New("terminal image file is too large")
	errTerminalCloseNotUndoable   = errors.New("terminal close can no longer be undone")
	errTerminalWorkspaceNotFound  = errors.New("terminal workspace was not found")
	errTerminalWorkspaceAmbiguous = errors.New("terminal workspace name is shared by more than one workspace")
	errTerminalWaitTimeout        = errors.New("terminal wait timed out")
	errTerminalDeliveryFailed     = errors.New("terminal command was not delivered")
)

func runTerminal(ctx context.Context, called terminalInvocation, environment commandEnvironment) int {
	stdout, stderr := environment.stdout, environment.stderr
	if called.pointsAtSelf() {
		id, err := ownTerminalSessionID(environment.variable)
		if err != nil {
			return finishTerminalFailure(called.JSON, err, stdout, stderr)
		}
		called.ownSessionID = id
	}
	engine, err := openEngineAPI(ctx, environment.stateDir, environment.client)
	if err != nil {
		return finishTerminalFailure(called.JSON, err, stdout, stderr)
	}
	defer func() { _ = engine.Close() }()

	result, err := executeTerminal(ctx, engine, called)
	if err != nil {
		return finishTerminalFailure(called.JSON, err, stdout, stderr)
	}
	if called.JSON {
		if err := writeCommandSuccess(stdout, result); err != nil {
			return exitFailure
		}
		return 0
	}
	writeTerminalResult(environment, called, result)
	return 0
}

func executeTerminal(ctx context.Context, engine *engineAPI, called terminalInvocation) (any, error) {
	switch called.Action {
	case terminalList:
		return listTerminalSessions(ctx, engine)
	case terminalCreate:
		return createTerminalSession(ctx, engine, called)
	case terminalProfiles:
		return listShellProfiles(ctx, engine)
	case terminalSnippets:
		return listSavedSnippets(ctx, engine)
	case terminalWaiting:
		return listWaitingPrograms(ctx, engine)
	case terminalRestore:
		return restoreTerminals(ctx, engine, called.Restore)
	case terminalUndoClose:
		return undoTerminalClose(ctx, engine, called)
	}

	listed, err := terminalSessions(ctx, engine)
	if err != nil {
		return nil, err
	}
	session, err := called.findSession(listed.Sessions, called.Selector)
	if err != nil {
		return nil, err
	}
	return executeOnTerminalSession(ctx, engine, called, terminalSessionChoice{chosen: session, all: listed.Sessions})
}

// terminalSessionChoice は、操作するセッションと、それを選んだ一覧である。
type terminalSessionChoice struct {
	chosen api.TerminalSession
	all    []api.TerminalSession
}

func executeOnTerminalSession(
	ctx context.Context, engine *engineAPI, called terminalInvocation, sessions terminalSessionChoice,
) (any, error) {
	session := sessions.chosen
	switch called.Action {
	case terminalShow:
		return readTerminalControl(ctx, engine, session.Id, 0, 0)
	case terminalRead:
		return readTerminalControl(ctx, engine, session.Id, called.Cursor, called.Limit)
	case terminalSend:
		if called.Snippet.Selector != "" {
			return sendTerminalSnippet(ctx, engine, session, called)
		}
		return sendTerminalInput(ctx, engine, session, terminalInput{command: &called.Text, submit: &called.Submit})
	case terminalPress:
		return sendTerminalInput(ctx, engine, session, terminalInput{keys: &called.Keys})
	case terminalWait:
		return waitForTerminal(ctx, engine, session.Id, called.WaitFor, called.Timeout)
	case terminalRename:
		return changeTerminalSession(ctx, engine, session.Id, terminalSessionChange{
			method: http.MethodPut, path: "/title", body: terminalTitleRequest(called),
		})
	case terminalMove:
		return moveTerminalSession(ctx, engine, called, sessions)
	case terminalClose:
		return closeTerminalSession(ctx, engine, session.Id, called.AllowUndo)
	case terminalReconnect:
		return changeTerminalSession(ctx, engine, session.Id, terminalSessionChange{method: http.MethodPost, path: "/reconnect"})
	case terminalStopReconnect:
		return changeTerminalSession(ctx, engine, session.Id, terminalSessionChange{method: http.MethodPost, path: "/reconnect/stop"})
	case terminalForward:
		return startTerminalForward(ctx, engine, session, called.Forward)
	case terminalRetryForward:
		return retryTerminalForward(ctx, engine, session.Id, called.Forward.ID)
	case terminalStopForward:
		return stopTerminalForward(ctx, engine, session.Id, called.Forward.ID)
	case terminalShowPrograms:
		return listTerminalPrograms(ctx, engine, session.Id)
	case terminalDirectory:
		return readTerminalDirectory(ctx, engine, session.Id)
	case terminalConversation:
		return readTerminalConversation(ctx, engine, session.Id, called.Conversation)
	case terminalAttachImage:
		return attachTerminalImage(ctx, engine, session.Id, called.ImagePath)
	default:
		return nil, errors.New("terminal action is not implemented")
	}
}

// terminalTitleRequest は、PUT /title の本文を作る。--auto のときは title を null で
// 送る。engine は null を受けると表示名の固定を外し、プログラムが付けたタイトル、
// 無ければ接続名かシェル名を表示名に戻す。
func terminalTitleRequest(called terminalInvocation) api.SetTerminalSessionTitleRequest {
	if called.UnpinTitle {
		return api.SetTerminalSessionTitleRequest{Title: nil}
	}
	return api.SetTerminalSessionTitleRequest{Title: &called.Title}
}

func terminalSessions(ctx context.Context, engine *engineAPI) (api.TerminalSessionList, error) {
	var listed api.TerminalSessionList
	if err := engine.getJSON(ctx, "/api/v1/terminal/sessions", &listed); err != nil {
		return api.TerminalSessionList{}, err
	}
	for _, session := range listed.Sessions {
		if session.Id == "" || len(session.Id) > maxTerminalSessionIDLength {
			return api.TerminalSessionList{}, errEngineInvalidResponse
		}
	}
	return listed, nil
}

func readTerminalControl(
	ctx context.Context, engine *engineAPI, id string, cursor uint64, limit int,
) (terminalControlWire, error) {
	path := terminalSessionPath(id) + "/control?cursor=" +
		strconv.FormatUint(cursor, 10) + "&limit=" + strconv.Itoa(limit)
	var control terminalControlWire
	if err := engine.getJSON(ctx, path, &control); err != nil {
		return terminalControlWire{}, err
	}
	if control.Session.Id != id || control.Generation == 0 || !validTerminalWaitState(control.State) ||
		!control.Cursor.validFor(cursor, limit) || !plainTerminalOutput(control.Output, limit) {
		return terminalControlWire{}, errEngineInvalidResponse
	}
	return control, nil
}

// validFor は、この範囲が、cursor から最大 limit バイトを求めた問いへの答えとして
// 辻褄が合うかを返す。求めた位置より前の出力が消えていれば、Truncated を立てて、
// 残っている先頭から返すはずである。
func (reply terminalControlCursor) validFor(cursor uint64, limit int) bool {
	if reply.Requested != cursor || reply.Start > reply.Next || reply.Next > reply.End ||
		reply.Next-reply.Start > uint64(limit) {
		return false
	}
	if reply.Truncated {
		return reply.Start > cursor
	}
	return reply.Start == cursor
}

func plainTerminalOutput(output string, limit int) bool {
	if len(output) > limit {
		return false
	}
	for _, character := range output {
		if character == '\n' || character == '\t' {
			continue
		}
		if character == '\x1b' || unicode.IsControl(character) {
			return false
		}
	}
	return true
}

// terminalWaitPollInterval は、terminal wait がセッションの状態を尋ね直す間隔で
// ある。状態が変わってから気付くまでの遅れがこの間隔以下になり、スクリプトが
// 次へ進むのを人が待たされたと感じない。
const terminalWaitPollInterval = 200 * time.Millisecond

func waitForTerminal(
	ctx context.Context, engine *engineAPI, id, wanted string, timeout time.Duration,
) (terminalControlWire, error) {
	waitContext, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	ticker := time.NewTicker(terminalWaitPollInterval)
	defer ticker.Stop()
	for {
		control, err := readTerminalControl(waitContext, engine, id, 0, 0)
		if err != nil {
			return terminalControlWire{}, err
		}
		if control.State == wanted {
			return control, nil
		}
		select {
		case <-waitContext.Done():
			if errors.Is(waitContext.Err(), context.DeadlineExceeded) {
				return terminalControlWire{}, errTerminalWaitTimeout
			}
			return terminalControlWire{}, waitContext.Err()
		case <-ticker.C:
		}
	}
}

func finishTerminalFailure(asJSON bool, err error, stdout, stderr io.Writer) int {
	return finishCommandFailure(commandFailureReport{
		cause: err, failure: classifyTerminalFailure(err),
		asJSON: asJSON, stdout: stdout, stderr: stderr,
		writeHuman: func(stderr io.Writer, failure commandFailure) {
			if refusal := snippetVariableRefusal(err); refusal != "" {
				fmt.Fprintln(stderr, "sshc: "+refusal)
				return
			}
			writeHumanTerminalFailure(stderr, failure)
		},
	})
}

// classifyTerminalFailure は、ターミナルの操作に固有の失敗を種別に分け、ほかは共通の分け方に任せる。
func classifyTerminalFailure(err error) commandFailure {
	switch {
	case errors.Is(err, errTerminalSessionNotFound):
		return commandFailure{Kind: "terminal_session_not_found", Retryable: false}
	case errors.Is(err, errTerminalSelectorAmbiguous):
		return commandFailure{Kind: "terminal_session_ambiguous", Retryable: false}
	case errors.Is(err, errTerminalSelfUnknown):
		return commandFailure{Kind: "terminal_self_unknown", Retryable: false}
	case errors.Is(err, errTerminalImageUnreadable):
		return commandFailure{Kind: "terminal_image_unreadable", Retryable: false}
	case errors.Is(err, errTerminalImageTooLarge):
		return commandFailure{Kind: "terminal_image_too_large", Retryable: false}
	case errors.Is(err, errSnippetNotFound):
		return commandFailure{Kind: "snippet_not_found", Retryable: false}
	case errors.Is(err, errSnippetAmbiguous):
		return commandFailure{Kind: "snippet_ambiguous", Retryable: false}
	case errors.Is(err, errSnippetSecretVariable):
		return commandFailure{Kind: "snippet_secret_variable", Retryable: false}
	case errors.Is(err, errTerminalCloseNotUndoable):
		return commandFailure{Kind: "terminal_close_not_undoable", Retryable: false}
	case errors.Is(err, errTerminalWorkspaceNotFound):
		return commandFailure{Kind: "terminal_workspace_not_found", Retryable: false}
	case errors.Is(err, errTerminalWorkspaceAmbiguous):
		return commandFailure{Kind: "terminal_workspace_ambiguous", Retryable: false}
	case errors.Is(err, errTerminalWaitTimeout):
		return commandFailure{Kind: "terminal_wait_timeout", Retryable: true}
	case errors.Is(err, errTerminalDeliveryFailed):
		return commandFailure{Kind: "terminal_command_delivery_failed", Retryable: true}
	default:
		return classifyCommandFailure(err)
	}
}

// writeHumanTerminalFailure は、ターミナルの操作に固有の失敗の種別を人向けの文で書く。
func writeHumanTerminalFailure(stderr io.Writer, failure commandFailure) {
	switch failure.Kind {
	case "terminal_session_not_found":
		fmt.Fprintln(stderr, "sshc: no terminal matches that session ID")
	case "terminal_session_ambiguous":
		fmt.Fprintln(stderr, "sshc: that session ID prefix matches more than one terminal; use more characters")
	case "terminal_self_unknown":
		fmt.Fprintln(stderr, "sshc: cannot tell which terminal this is; self works in a local shell opened by the running engine, but not inside tmux or screen. Pass a session ID instead")
	case "terminal_workspace_not_found":
		fmt.Fprintln(stderr, "sshc: no terminal workspace has that ID or name")
	case "terminal_workspace_ambiguous":
		fmt.Fprintln(stderr, "sshc: more than one terminal workspace has that name; use its ID from sshc workspace list")
	case "invalid_terminal_workspace_name":
		fmt.Fprintln(stderr, "sshc: that name cannot be used for this workspace; only the built-in workspaces accept --auto")
	case "terminal_workspace_exists":
		fmt.Fprintln(stderr, "sshc: another terminal workspace already has that name; choose a different name")
	case "terminal_workspace_limit":
		fmt.Fprintln(stderr, "sshc: no more terminal workspaces can be created")
	case "terminal_workspace_built_in":
		fmt.Fprintln(stderr, "sshc: the built-in workspaces cannot be deleted; hide one instead")
	case "terminal_close_not_undoable":
		fmt.Fprintln(stderr, "sshc: that terminal can no longer be reopened")
	case "terminal_reconnect_unavailable":
		fmt.Fprintln(stderr, "sshc: only an SSH terminal whose connection has ended can be reconnected")
	case "terminal_not_reconnecting":
		fmt.Fprintln(stderr, "sshc: that terminal is not reconnecting")
	case "terminal_forward_unavailable":
		fmt.Fprintln(stderr, "sshc: ports can be forwarded only through a connected SSH terminal")
	case "terminal_forward_not_found":
		fmt.Fprintln(stderr, "sshc: that terminal has no such forward; see sshc terminal show")
	case "terminal_conversation_unavailable":
		fmt.Fprintln(stderr, "sshc: no Claude Code conversation can be read in that terminal")
	case "terminal_conversation_not_an_image":
		fmt.Fprintln(stderr, "sshc: that file is not a PNG, JPEG, GIF or WebP image")
	case "terminal_image_unreadable":
		fmt.Fprintln(stderr, "sshc: that image file cannot be read")
	case "snippet_not_found":
		fmt.Fprintln(stderr, "sshc: no snippet has that ID or name; see sshc terminal snippets")
	case "snippet_ambiguous":
		fmt.Fprintln(stderr, "sshc: more than one snippet has that name; use its ID from sshc terminal snippets")
	case "snippet_secret_variable":
		fmt.Fprintln(stderr, "sshc: that snippet has a secret variable; send it from the web UI, because command arguments are visible to other processes")
	case "snippet_steps_startup_only":
		fmt.Fprintln(stderr, "sshc: that snippet is made of steps, which run only when a connection starts")
	case "invalid_terminal_command":
		fmt.Fprintln(stderr, "sshc: the engine cannot send that; a variable is missing, unknown, or has a value of another type")
	case "terminal_command_insert_unsafe":
		fmt.Fprintln(stderr, "sshc: --no-enter cannot send line breaks or other control characters")
	case "terminal_image_too_large":
		fmt.Fprintln(stderr, "sshc: that image file is too large; the limit is 20 MiB")
	case "terminal_directory_unavailable":
		fmt.Fprintln(stderr, "sshc: the working directory can be read only in a running local shell on Linux")
	case "invalid_terminal_keys":
		fmt.Fprintln(stderr, "sshc: the engine does not know one of those keys")
	case "terminal_wait_timeout":
		fmt.Fprintln(stderr, "sshc: terminal wait timed out")
	case "terminal_command_delivery_failed", "terminal_command_target_unavailable", "terminal_command_target_changed":
		fmt.Fprintln(stderr, "sshc: the terminal changed or exited before the command could be delivered")
	default:
		fmt.Fprintf(stderr, "sshc: terminal operation failed (%s)\n", failure.Kind)
	}
}
