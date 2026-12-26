package main

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"

	"sshc/internal/httpserver"
)

type terminalAction uint8

const (
	terminalInvalid terminalAction = iota
	terminalList
	terminalShow
	terminalRead
	terminalSend
	terminalPress
	terminalWait
	terminalCreate
	terminalRename
	terminalMove
	terminalClose
	terminalUndoClose
	terminalReconnect
	terminalStopReconnect
	terminalForward
	terminalStopForward
	terminalRetryForward
	terminalProfiles
	terminalRestore
	terminalWaiting
	terminalShowPrograms
	terminalDirectory
	terminalConversation
	terminalAttachImage
	terminalSnippets
)

type terminalInvocation struct {
	Action   terminalAction
	Selector string
	Kind     string
	Alias    string
	// Keys は、press で順に押すキーの名前である。
	Keys []string
	// Workspace は --workspace の値（ワークスペースの ID か名前）である。create では、空なら
	// 非表示の agents に入れる。LLM などがコマンドで開いた接続を、画面の一覧に混ぜない。
	Workspace string
	// Directory と ShellProfile は、create の開始フォルダと、シェルのプロファイルの ID である。
	// 空なら、設定の既定に任せる。
	Directory    string
	ShellProfile string
	// Before は、move で、この前に置くセッションである。空なら、ワークスペースの最後に置く。
	Before string
	// AllowUndo は close --allow-undo で立つ。画面と同じく、取り消せる時間のあいだ止めずに持つ。
	AllowUndo bool
	// ImagePath は、attach-image で渡す、このマシンの画像ファイルである。
	ImagePath    string
	Conversation terminalConversationRequest
	Forward      terminalForwardRequest
	Restore      terminalRestoreRequest
	Title        string
	// UnpinTitle は rename --auto で立つ。Title の代わりに表示名の固定を外し、
	// 画面の「Use automatic name」と同じく自動の名前へ戻す。
	UnpinTitle bool
	Text       string
	Snippet    terminalSnippetRequest
	Cursor     uint64
	Limit      int
	WaitFor    string
	Timeout    time.Duration
	JSON       bool
	Submit     bool

	// ownSessionID は、self が指すセッションの ID である。引数ではなく、runTerminal が環境から入れる。
	ownSessionID string
}

const (
	// terminal read --limit の既定と上限は engine の /control と同じにする。範囲の
	// 正本は engine で、CLI が狭く断ったり、engine が断る値を送ったりしない。
	terminalCLIDefaultReadBytes = httpserver.DefaultTerminalControlReadBytes
	terminalCLIMaxReadBytes     = httpserver.MaxTerminalControlReadBytes
	// terminalCLIDefaultWaitTimeout は terminal wait --timeout の既定である。接続と
	// ログインを待つには足り、状態が変わらないまま止まったスクリプトを長く残さない。
	terminalCLIDefaultWaitTimeout = 5 * time.Minute
	// terminalCLIMaxWaitTimeout は terminal wait --timeout の上限である。単位の
	// 打ち間違い（24h のつもりの 240h など）で何日も待ち続けないためのもの。
	terminalCLIMaxWaitTimeout = 24 * time.Hour
)

// terminalActionDefinition は、操作 1 つの引数の読み方である。
type terminalActionDefinition struct {
	action terminalAction
	// withoutSession は、操作名の直後にセッションの ID を取らないことを表す。
	withoutSession bool
	// read は、操作名（と ID）の後ろの引数を読む。
	read func(args []string, parsed *terminalInvocation) error
}

var terminalActions = map[string]terminalActionDefinition{
	"list":           {action: terminalList, withoutSession: true, read: terminalJSONReader("terminal list")},
	"show":           {action: terminalShow, read: terminalJSONReader("terminal show")},
	"read":           {action: terminalRead, read: readTerminalReadOptions},
	"send":           {action: terminalSend, read: readTerminalSendOptions},
	"press":          {action: terminalPress, read: readTerminalPress},
	"wait":           {action: terminalWait, read: readTerminalWaitOptions},
	"create":         {action: terminalCreate, withoutSession: true, read: readTerminalCreate},
	"rename":         {action: terminalRename, read: readTerminalRename},
	"move":           {action: terminalMove, read: readTerminalMove},
	"close":          {action: terminalClose, read: readTerminalClose},
	"undo-close":     {action: terminalUndoClose, read: terminalJSONReader("terminal undo-close")},
	"reconnect":      {action: terminalReconnect, read: terminalJSONReader("terminal reconnect")},
	"stop-reconnect": {action: terminalStopReconnect, read: terminalJSONReader("terminal stop-reconnect")},
	"forward":        {action: terminalForward, read: readTerminalForward},
	"stop-forward":   {action: terminalStopForward, read: terminalForwardIDReader("terminal stop-forward")},
	"retry-forward":  {action: terminalRetryForward, read: terminalForwardIDReader("terminal retry-forward")},
	"profiles":       {action: terminalProfiles, withoutSession: true, read: terminalJSONReader("terminal profiles")},
	"waiting":        {action: terminalWaiting, withoutSession: true, read: terminalJSONReader("terminal waiting")},
	"programs":       {action: terminalShowPrograms, read: terminalJSONReader("terminal programs")},
	"directory":      {action: terminalDirectory, read: terminalJSONReader("terminal directory")},
	"conversation":   {action: terminalConversation, read: readTerminalConversationOptions},
	"attach-image":   {action: terminalAttachImage, read: readTerminalAttachImage},
	"snippets":       {action: terminalSnippets, withoutSession: true, read: terminalJSONReader("terminal snippets")},
	"restore":        {action: terminalRestore, withoutSession: true, read: readTerminalRestore},
}

var (
	terminalReadOptions = commandOptions{command: "terminal read", options: []commandOption{
		valueOption("--cursor"), valueOption("--limit"), jsonOption,
	}}
	terminalSendOptions = commandOptions{command: "terminal send", options: []commandOption{
		valueOption("--text"), valueOption("--snippet"), switchOption("--no-enter"), jsonOption,
	}}
	terminalWaitOptions = commandOptions{command: "terminal wait", options: []commandOption{
		valueOption("--for"), valueOption("--timeout"), jsonOption,
	}}
	// terminalRenameOptions は "--" の後ろをオプションとして読まない。"-dev" のように "-" で
	// 始まる名前は、ほかの位置ではオプションとして断られるので、"--" の後ろに書いて付ける。
	terminalRenameOptions = commandOptions{command: "terminal rename", options: []commandOption{
		switchOption("--auto"), jsonOption,
	}, endsAtDelimiter: true}
	terminalReadLimitBounds = integerBounds{minimum: 0, maximum: terminalCLIMaxReadBytes, kind: "a number"}
)

func parseTerminalInvocation(args []string) (invocation, error) {
	if len(args) == 0 {
		return invalidInvocation("terminal requires an action")
	}
	if helpRequested(args) {
		return helpInvocation(canonicalCLICommand(cliCommandTerminal)), nil
	}
	if len(args) > 1 && validTerminalAction(args[0]) && isHelpFlag(args[1]) {
		return helpInvocation(canonicalCLICommand(cliCommandTerminal) + " " + args[0]), nil
	}
	definition, known := terminalActions[args[0]]
	if !known {
		return invalidInvocation(fmt.Sprintf("unknown terminal action %q", args[0]))
	}
	rest := args[1:]
	parsed := terminalInvocation{
		Action: definition.action, Submit: true,
		Limit: terminalCLIDefaultReadBytes, Timeout: terminalCLIDefaultWaitTimeout,
	}
	if !definition.withoutSession {
		selector, remaining, err := takeTerminalSelector("terminal "+args[0], rest)
		if err != nil {
			return invalidInvocation(err.Error())
		}
		parsed.Selector, rest = selector, remaining
	}
	if err := definition.read(rest, &parsed); err != nil {
		return invalidInvocation(err.Error())
	}
	return invocation{Kind: invocationTerminal, JSON: parsed.JSON, Terminal: &parsed}, nil
}

// terminalJSONReader は、--json だけを受け取る操作の引数の読み方を返す。
func terminalJSONReader(command string) func([]string, *terminalInvocation) error {
	return func(args []string, parsed *terminalInvocation) error {
		var err error
		parsed.JSON, err = parseOptionalJSON(command, args)
		return err
	}
}

// takeTerminalSelector は、操作名の直後に置くセッション ID を取り出し、残りの引数を返す。
func takeTerminalSelector(command string, args []string) (string, []string, error) {
	if len(args) < 1 {
		return "", nil, fmt.Errorf("%s requires a session ID", command)
	}
	if err := validateTerminalSelector(args[0]); err != nil {
		return "", nil, err
	}
	return args[0], args[1:], nil
}

func readTerminalReadOptions(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalReadOptions.parseWithoutPositionals(args)
	if err != nil {
		return err
	}
	if value, found := arguments.value("--cursor"); found {
		cursor, err := strconv.ParseUint(value, 10, 64)
		if err != nil {
			return fmt.Errorf("terminal read --cursor requires a number")
		}
		parsed.Cursor = cursor
	}
	if parsed.Limit, err = arguments.integer("--limit", terminalReadLimitBounds, parsed.Limit); err != nil {
		return err
	}
	parsed.JSON = arguments.has("--json")
	return nil
}

func readTerminalSendOptions(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalSendOptions.parse(args)
	if err != nil {
		return err
	}
	parsed.Submit = !arguments.has("--no-enter")
	parsed.JSON = arguments.has("--json")
	if arguments.has("--snippet") {
		return readTerminalSnippet(arguments, parsed)
	}
	if len(arguments.positionals) != 0 {
		return fmt.Errorf("terminal send does not take %q", arguments.positionals[0])
	}
	text, found := arguments.value("--text")
	if !found || text == "" {
		return fmt.Errorf("terminal send requires a non-empty --text value or --snippet")
	}
	parsed.Text = text
	return nil
}

func readTerminalSnippet(arguments commandArguments, parsed *terminalInvocation) error {
	selector, _ := arguments.value("--snippet")
	if selector == "" || arguments.has("--text") {
		return fmt.Errorf("terminal send requires either --text or --snippet with an ID or a name")
	}
	inputs, err := readSnippetInputs(arguments.positionals)
	parsed.Snippet = terminalSnippetRequest{Selector: selector, Inputs: inputs}
	return err
}

func readTerminalWaitOptions(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalWaitOptions.parseWithoutPositionals(args)
	if err != nil {
		return err
	}
	state, found := arguments.value("--for")
	if !found {
		return fmt.Errorf("terminal wait requires --for")
	}
	if !validTerminalWaitState(state) {
		return fmt.Errorf("terminal wait --for requires an explicit lifecycle state")
	}
	parsed.WaitFor = state
	if value, found := arguments.value("--timeout"); found {
		timeout, err := time.ParseDuration(value)
		if err != nil || timeout <= 0 || timeout > terminalCLIMaxWaitTimeout {
			return fmt.Errorf("terminal wait --timeout must be greater than zero and at most %d hours",
				int(terminalCLIMaxWaitTimeout/time.Hour))
		}
		parsed.Timeout = timeout
	}
	parsed.JSON = arguments.has("--json")
	return nil
}

func readTerminalRename(args []string, parsed *terminalInvocation) error {
	arguments, err := terminalRenameOptions.parse(args)
	if err != nil {
		return err
	}
	parsed.JSON = arguments.has("--json")
	parsed.Title, parsed.UnpinTitle, err = readNameOrAuto(arguments, "title", slices.Concat(arguments.positionals, arguments.rest))
	return err
}

func validateTerminalSelector(selector string) error {
	if selector == terminalSelfSelector {
		return nil
	}
	if len(selector) < 8 || len(selector) > 64 {
		return fmt.Errorf("terminal session ID must be self, an ID or a unique prefix of at least 8 hexadecimal characters")
	}
	for _, character := range selector {
		if !strings.ContainsRune("0123456789abcdef", character) {
			return fmt.Errorf("terminal session ID must use lowercase hexadecimal characters")
		}
	}
	return nil
}
