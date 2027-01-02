package snippets

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"errors"
	"time"
)

const (
	// SchemaVersion 3 は手順のスニペット（Snippet.Steps）を足した版である。版 2 の文書は手順が無い
	// だけなので、そのまま読む（oldestReadableSchemaVersion）。
	SchemaVersion         = 3
	PathRelative          = "sshc/snippets.json"
	MaxSnippets           = 256
	MaxVariables          = 32
	MaxTargets            = 64
	MaxTargetIDBytes      = 255 // api/openapi.yaml の targetId の maxLength と同じ値
	MaxConcurrency        = 8
	DefaultConcurrency    = 4
	MaxNameBytes          = 96
	MaxDescriptionBytes   = 2048
	MaxCommandBytes       = 64 << 10
	MaxVariableValueBytes = 16 << 10
	MaxResultBytes        = 256 << 10
	MaxRetainedJobs       = 128
)

// MaxStartupBindings は、起動スニペットを割り当てられるホストの数の上限である。
// 文書は丸ごと復号して読むので、割り当てに保存する入力で際限なく大きくしない。
// 値は、同期で文書を受け取る今までの sshc が受け付ける 64 に据え置く。
const MaxStartupBindings = 64

// oldestReadableSchemaVersion は、読める文書のいちばん古い版である。
const oldestReadableSchemaVersion = 2

var (
	ErrInvalidSnippet     = errors.New("snippet is invalid")
	ErrInvalidVariable    = errors.New("snippet variable is invalid")
	ErrUnknownVariable    = errors.New("input was supplied for an unknown variable")
	ErrMissingVariable    = errors.New("a required snippet variable is missing")
	ErrMalformedTemplate  = errors.New("snippet template contains a malformed placeholder")
	ErrUnknownSnippet     = errors.New("snippet does not exist")
	ErrDuplicateSnippet   = errors.New("snippet id already exists")
	ErrInvalidTarget      = errors.New("snippet target is invalid")
	ErrDuplicateTarget    = errors.New("snippet target appears more than once")
	ErrPreviewChanged     = errors.New("snippet preview changed before execution")
	ErrNoResolver         = errors.New("no snippet target resolver is available")
	ErrNoRunner           = errors.New("no snippet command runner is available")
	ErrNoRepository       = errors.New("no snippet repository is available")
	ErrInvalidDocument    = errors.New("snippets document is invalid")
	ErrTooManySnippets    = errors.New("the snippet library is full")
	ErrUnsupportedVersion = errors.New("snippets were written by a newer version of sshc")
	ErrNoProtection       = errors.New("snippet encryption is not configured")
	ErrUnknownJob         = errors.New("snippet execution job does not exist")
	ErrJobFinished        = errors.New("snippet execution job has already finished")
	ErrTooManyJobs        = errors.New("too many snippet execution jobs are active")
	ErrNoStartup          = errors.New("host has no startup snippet")
	// ErrStartupDestinationChanged は、割り当てた時から接続先が変わったので、起動
	// スニペットを送らないことを表す。
	ErrStartupDestinationChanged = errors.New("the host's destination changed after the startup snippet was assigned")
	// ErrTooManyStartupBindings は、起動スニペットを割り当てたホストが上限に
	// 達しているので、新しいホストへは割り当てられないことを表す。
	ErrTooManyStartupBindings = errors.New("too many hosts have a startup snippet")
)

type VariableType string

const (
	VariableString  VariableType = "string"
	VariableInteger VariableType = "integer"
	VariableBoolean VariableType = "boolean"
	VariableSecret  VariableType = "secret"
)

// Variable declares one {{name}} placeholder. Default is nil when no default
// exists; an explicit empty-string default is therefore distinguishable.
type Variable struct {
	Name        string       `json:"name"`
	Type        VariableType `json:"type"`
	Required    bool         `json:"required,omitempty"`
	Default     *string      `json:"default,omitempty"`
	Description string       `json:"description,omitempty"`
}

// Snippet is a command, or, when Steps is not empty, steps that wait for the shell before they type (steps.go). A
// snippet of steps has no Command.
type Snippet struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Command     string `json:"command"`
	Steps       []Step `json:"steps,omitempty"`
	// WaitSeconds is how long each step waits for its text; 0 is DefaultWaitSeconds. Only a snippet of steps has one.
	WaitSeconds int        `json:"waitSeconds,omitempty"`
	Variables   []Variable `json:"variables"`
	CreatedAt   time.Time  `json:"createdAt"`
	UpdatedAt   time.Time  `json:"updatedAt"`
}

// Draft is the caller-editable portion of a snippet. IDs and timestamps are
// assigned by Service.
type Draft struct {
	Name        string
	Description string
	Command     string
	Steps       []Step
	WaitSeconds int
	Variables   []Variable
}

// Startup binds one host alias to one snippet. Inputs are part of the encrypted
// snippet document and travel only inside the encrypted remote snapshot.
type Startup struct {
	Alias     string            `json:"alias"`
	SnippetID string            `json:"snippetId"`
	Inputs    map[string]string `json:"inputs,omitempty"`
	// Binding は、割り当てたときに解決した接続先の digest（Resolution.Binding）である。
	// Inputs にはシークレットの値が入るので、接続先が変わったら送らない。保存済み
	// パスワードと同じ規則である。alias を含まないので、改名しても変わらない。
	Binding string `json:"binding,omitempty"`
}

// StartupAssignment は、画面に出す起動スニペットの割り当てである。入力値は
// シークレットを含むので載せない。
type StartupAssignment struct {
	Alias     string `json:"alias"`
	SnippetID string `json:"snippetId"`
	// Stale は、割り当てた時から接続先が変わったため、接続時に送るのを止めて
	// いることを示す。割り当て直すまで送らない。
	Stale bool `json:"stale"`
}

type Library struct {
	Snippets []Snippet `json:"snippets"`
	Startup  []Startup `json:"startup,omitempty"`
}

type Target struct {
	Alias    string `json:"alias"`
	HostName string `json:"hostName"`
	User     string `json:"user"`
	Port     string `json:"port"`
	// Route is ordered from the first ProxyJump hop to the final destination.
	// It is both shown at confirmation time and included in preview evidence, so
	// a later ProxyCommand or authentication-route change invalidates the token.
	Route []RouteHop `json:"route,omitempty"`
}

type RouteHop struct {
	Alias             string   `json:"alias"`
	HostName          string   `json:"hostName"`
	User              string   `json:"user"`
	Port              string   `json:"port"`
	ProxyCommand      string   `json:"proxyCommand,omitempty"`
	StrictHostKey     string   `json:"strictHostKey"`
	Authentication    []string `json:"authentication"`
	IdentityFiles     []string `json:"identityFiles,omitempty"`
	IdentitiesOnly    bool     `json:"identitiesOnly,omitempty"`
	HostKeyAlgorithms []string `json:"hostKeyAlgorithms,omitempty"`
}

type CommandOutput struct {
	ExitCode  int
	Stdout    []byte
	Stderr    []byte
	Truncated bool
}

type RunFunc func(ctx context.Context, command string) (CommandOutput, error)

// Resolution binds the displayable target to the exact resolved SSH target
// that Run will use. The adapter should capture its native sshclient.Target in
// Run so configuration cannot change between evidence verification and launch.
type Resolution struct {
	Target Target
	Run    RunFunc
	// Binding は、解決した接続先とルートの digest（sshclient.Target の
	// AuthenticationBinding）である。起動スニペットの割り当てをこの値に結び付ける。
	Binding string
}

type ResolveFunc func(alias string) (Resolution, error)

// RequestedTarget gives one execution target a caller-stable identity. Alias
// resolves the SSH host; TargetID distinguishes multiple workspace panes that
// intentionally point at the same alias.
type RequestedTarget struct {
	TargetID string `json:"targetId"`
	Alias    string `json:"alias"`
}

type PreviewRequest struct {
	SnippetID string            `json:"snippetId,omitempty"`
	Command   string            `json:"command,omitempty"`
	Aliases   []string          `json:"aliases,omitempty"`
	Targets   []RequestedTarget `json:"targets,omitempty"`
	Inputs    map[string]string `json:"inputs"`
}

// CommandRequest identifies one ad-hoc command or saved snippet without an SSH
// destination. Terminal broadcast uses it because the destination is an
// already-open terminal session, not an alias which should be resolved and
// dialled again.
type CommandRequest struct {
	SnippetID string            `json:"snippetId,omitempty"`
	Command   string            `json:"command,omitempty"`
	Inputs    map[string]string `json:"inputs"`
}

// PreparedCommand is an expanded command for an existing terminal. Command is
// intentionally an internal Go field: HTTP previews expose Display only.
type PreparedCommand struct {
	SnippetID string
	Command   string
	Display   string
	Evidence  string
	// ActionEvidence binds the server-side one-time action to the actual
	// expanded command. Evidence is the public digest of the redacted display.
	ActionEvidence string
	// Secrets are the values of the secret variables in Command, which a shell echoes back as it is typed.
	Secrets []string
}

type TargetPreview struct {
	TargetID string `json:"targetId"`
	Target   Target `json:"target"`
	Command  string `json:"command"`
}

type Preview struct {
	Evidence       string          `json:"evidence"`
	ActionEvidence string          `json:"-"`
	SnippetID      string          `json:"snippetId"`
	Targets        []TargetPreview `json:"targets"`
}

// ActionTarget binds the one-time confirmation token to the selected snippet
// or, for an ad-hoc command, to the exact preview evidence.
func (p Preview) ActionTarget() string {
	if p.SnippetID != "" {
		return p.SnippetID
	}
	return "command:" + p.Evidence
}

// Matches は、evidence が、この展開結果を画面で確認したときのものかを返す。
func (p Preview) Matches(evidence string) bool {
	if len(evidence) != sha256.Size*2 || len(p.Evidence) != sha256.Size*2 {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(evidence), []byte(p.Evidence)) == 1
}

type ExecuteRequest struct {
	PreviewRequest
	Evidence    string `json:"evidence"`
	Concurrency int    `json:"concurrency"`
}

type TargetStatus string

const (
	TargetQueued    TargetStatus = "queued"
	TargetRunning   TargetStatus = "running"
	TargetSucceeded TargetStatus = "succeeded"
	TargetFailed    TargetStatus = "failed"
	TargetCancelled TargetStatus = "cancelled"
)

type TargetResult struct {
	TargetID  string       `json:"targetId"`
	Alias     string       `json:"alias"`
	Status    TargetStatus `json:"status"`
	ExitCode  int          `json:"exitCode,omitempty"`
	Stdout    string       `json:"stdout,omitempty"`
	Stderr    string       `json:"stderr,omitempty"`
	Truncated bool         `json:"truncated,omitempty"`
	Problem   string       `json:"problem,omitempty"`
}

type JobStatus string

const (
	JobRunning   JobStatus = "running"
	JobCompleted JobStatus = "completed"
	JobCancelled JobStatus = "cancelled"
)

type Job struct {
	ID         string         `json:"id"`
	Status     JobStatus      `json:"status"`
	StartedAt  time.Time      `json:"startedAt"`
	FinishedAt *time.Time     `json:"finishedAt,omitempty"`
	Results    []TargetResult `json:"results"`
}
