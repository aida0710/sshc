package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strconv"

	"sshc/internal/api"
)

// terminalForwardRequest は、forward・stop-forward・retry-forward の指定である。
type terminalForwardRequest struct {
	// ID は、開いてある転送の ID である。stop-forward と retry-forward だけが使う。
	ID string
	// Kind は local・remote・dynamic のどれかである。
	Kind string
	// ListenPort が 0 なら、sshcエンジンが空いているポートを選ぶ（local と dynamic だけ）。
	ListenPort int
	// Destination は、local と remote の転送先（host:port）である。
	Destination string
}

const maxPort = 65535

var terminalForwardOptions = commandOptions{command: "terminal forward", options: []commandOption{jsonOption}}

func readTerminalForward(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalForwardOptions.parse(args)
	if err != nil {
		return err
	}
	words := arguments.positionals
	if len(words) == 0 || !slices.Contains([]string{"local", "remote", "dynamic"}, words[0]) {
		return fmt.Errorf("terminal forward requires local, remote, or dynamic")
	}
	request := terminalForwardRequest{Kind: words[0]}
	switch {
	case request.Kind == "dynamic" && len(words) != 2:
		return fmt.Errorf("terminal forward dynamic requires only a listen port")
	case request.Kind != "dynamic" && len(words) != 3:
		return fmt.Errorf("terminal forward %s requires a listen port and a destination host:port", request.Kind)
	case request.Kind != "dynamic":
		request.Destination = words[2]
	}
	minimum := 0
	if request.Kind == "remote" {
		minimum = 1
	}
	if request.ListenPort, err = strconv.Atoi(words[1]); err != nil || request.ListenPort < minimum || request.ListenPort > maxPort {
		return fmt.Errorf("terminal forward %s requires a listen port from %d to %d", request.Kind, minimum, maxPort)
	}
	parsed.Forward, parsed.JSON = request, arguments.has("--json")
	return nil
}

// terminalForwardIDReader は、開いてある転送の ID を 1 つ受け取る操作の引数の読み方を返す。
func terminalForwardIDReader(command string) func([]string, *terminalInvocation) error {
	return func(args []string, parsed *terminalInvocation) error {
		arguments, err := commandOptions{command: command, options: []commandOption{jsonOption}}.parse(args)
		if err != nil {
			return err
		}
		if len(arguments.positionals) != 1 || arguments.positionals[0] == "" {
			return fmt.Errorf("%s requires one forward ID, as shown by sshc terminal show", command)
		}
		parsed.Forward, parsed.JSON = terminalForwardRequest{ID: arguments.positionals[0]}, arguments.has("--json")
		return nil
	}
}

// openedForward は、開いた転送である。
type openedForward struct{ api.TerminalForward }

func (opened openedForward) writeHuman(stdout io.Writer) {
	fmt.Fprintln(stdout, terminalForwardLine(opened.TerminalForward))
}

// stoppedForward は、止めた転送である。
type stoppedForward struct {
	ID      string `json:"id"`
	Stopped bool   `json:"stopped"`
}

func (stopped stoppedForward) writeHuman(stdout io.Writer) {
	fmt.Fprintf(stdout, "stopped  %s\n", safeTerminalCell(stopped.ID))
}

// terminalForwardLine は、転送 1 つを表の 1 行にする。
func terminalForwardLine(forward api.TerminalForward) string {
	line := fmt.Sprintf("%s  %s  %s", safeTerminalCell(forward.Id), forward.Kind, safeTerminalCell(forward.Listen))
	if forward.To != "" {
		line += " -> " + safeTerminalCell(forward.To)
	}
	if forward.Problem != "" {
		line += "  (" + safeTerminalCell(forward.Problem) + ")"
	}
	return line
}

func startTerminalForward(
	ctx context.Context, engine *engineAPI, session api.TerminalSession, request terminalForwardRequest,
) (openedForward, error) {
	body := api.StartTerminalForwardRequest{Kind: request.Kind, ListenPort: request.ListenPort}
	if request.Destination != "" {
		body.Destination = &request.Destination
	}
	updated, err := changeTerminalSession(ctx, engine, session.Id, terminalSessionChange{
		method: http.MethodPost, path: "/forwards", body: body,
	})
	if err != nil {
		return openedForward{}, err
	}
	// engine は開いた転送を名指しせず、一覧を返す。前に無かったものが、いま開いたものである。
	known := terminalForwards(session)
	for _, forward := range terminalForwards(updated) {
		isKnown := slices.ContainsFunc(known, func(other api.TerminalForward) bool { return other.Id == forward.Id })
		if !isKnown && forward.Kind == request.Kind {
			return openedForward{forward}, nil
		}
	}
	return openedForward{}, errEngineInvalidResponse
}

func retryTerminalForward(ctx context.Context, engine *engineAPI, sessionID, forwardID string) (openedForward, error) {
	updated, err := changeTerminalSession(ctx, engine, sessionID, terminalSessionChange{
		method: http.MethodPost, path: terminalForwardPath(forwardID) + "/retry",
	})
	if err != nil {
		return openedForward{}, err
	}
	for _, forward := range terminalForwards(updated) {
		if forward.Id == forwardID {
			return openedForward{forward}, nil
		}
	}
	return openedForward{}, errEngineInvalidResponse
}

func stopTerminalForward(ctx context.Context, engine *engineAPI, sessionID, forwardID string) (stoppedForward, error) {
	if _, err := changeTerminalSession(ctx, engine, sessionID, terminalSessionChange{
		method: http.MethodDelete, path: terminalForwardPath(forwardID),
	}); err != nil {
		return stoppedForward{}, err
	}
	return stoppedForward{ID: forwardID, Stopped: true}, nil
}

func terminalForwardPath(forwardID string) string { return "/forwards/" + url.PathEscape(forwardID) }

func terminalForwards(session api.TerminalSession) []api.TerminalForward {
	if session.Forwards == nil {
		return nil
	}
	return *session.Forwards
}
