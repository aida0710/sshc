package application

// このファイルの型は、handler がそのまま JSON にして返す API の契約である。
// internal/acceptance/contract_drift_test.go が api/openapi.yaml と照合する。

// EditKind は UI が要求できる操作を識別する。
type EditKind string

const (
	EditHostFields      EditKind = "host_fields"
	EditBlockRaw        EditKind = "block_raw"
	EditFileRaw         EditKind = "file_raw"
	EditRename          EditKind = "rename"
	EditDuplicate       EditKind = "duplicate"
	EditGroups          EditKind = "groups"
	EditMetadata        EditKind = "metadata"
	EditMove            EditKind = "move"
	EditMoveHosts       EditKind = "move_hosts"
	EditDeleteHosts     EditKind = "delete_hosts"
	EditComment         EditKind = "comment"
	EditFileRename      EditKind = "file_rename"
	EditFileDelete      EditKind = "file_delete"
	EditDirectoryCreate EditKind = "directory_create"
	EditDirectoryDelete EditKind = "directory_delete"
	EditIncludeAdd      EditKind = "include_add"
)

// EditRequest は、要求された 1 個の変更である。
type EditRequest struct {
	Kind     EditKind       `json:"kind"`
	Path     string         `json:"path,omitempty"`
	Base     string         `json:"base,omitempty"`
	Alias    string         `json:"alias,omitempty"`
	NewAlias string         `json:"newAlias,omitempty"`
	Fields   []FieldEdit    `json:"fields,omitempty"`
	Raw      string         `json:"raw,omitempty"`
	Comment  string         `json:"comment,omitempty"`
	Hosts    []HostIdentity `json:"hosts,omitempty"`
	// Bases は、Hosts が指すファイルごとの、画面が読み込んだときの中身である。
	// 同じファイルにある接続先がいくつあっても、中身は 1 回だけ送る。
	Bases []FileBase `json:"bases,omitempty"`
	// HostMetadata と HostMetadataBase は kind "metadata" の、Path と Alias が指す
	// 接続 1 件の新しい metadata と、画面が読み込んだときのその metadata である。
	// HostMetadata が nil なら entry を消し、HostMetadataBase が nil なら画面は
	// entry を見ていない。
	HostMetadata     *HostMetadata `json:"hostMetadata,omitempty"`
	HostMetadataBase *HostMetadata `json:"hostMetadataBase,omitempty"`
	// Groups と GroupsBase は kind "groups" の、新しいグループの設定と、画面が
	// 読み込んだときのグループの設定である。
	Groups           []GroupMetadata `json:"groups,omitempty"`
	GroupsBase       []GroupMetadata `json:"groupsBase,omitempty"`
	DestinationGroup string          `json:"destinationGroup,omitempty"`
	// DestinationPath と DestinationBase は、move の 2 番目のファイルを記述する。
	DestinationPath string `json:"destinationPath,omitempty"`
	DestinationBase string `json:"destinationBase,omitempty"`
	// AuthenticationRoutes は、行き先が変わる割り当ての一覧を見せた確認への答えである。
	AuthenticationRoutes *AuthenticationRouteConfirmation `json:"authenticationRoutes,omitempty"`
	// NewFile は、kind "file_raw" が新しいファイルを作ることを表す。既に何かある Path は断る。
	// 要求の本文には無く、ハンドラが問いの項目 newFile から入れる。
	NewFile bool `json:"-"`
}

// FileBase は、一括操作で書き換えるファイルと、画面が読み込んだときのその中身である。
type FileBase struct {
	Path string `json:"path"`
	Base string `json:"base"`
}

// SavePreview は、save が書き込むであろうものそのものである。
type SavePreview struct {
	Operation string          `json:"operation"`
	Diffs     []FileDiff      `json:"diffs"`
	Effective []EffectiveDiff `json:"effective,omitempty"`
	Notices   []Notice        `json:"notices,omitempty"`
}

// SaveResult は、commit された transaction を報告する。
type SaveResult struct {
	TransactionID string      `json:"transactionId"`
	Written       []string    `json:"written"`
	Preview       SavePreview `json:"preview"`
	// UndoSeconds は、この変更を取り消せる秒数である。取り消せる削除で、取り消せる時間がオフでないときだけ
	// 0 より大きい。画面はこのあいだ、知らせに［取り消す］を出す。
	UndoSeconds int `json:"undoSeconds,omitempty"`
}

// SettingsSaveResult は、設定（全体の設定・プリセット・マシン・ショートカット）を書いた結果である。
// 編集のプレビューを持たない。空のプレビューを運ぶと、応答の約束（SaveResult.preview）に反する。
type SettingsSaveResult struct {
	TransactionID string   `json:"transactionId"`
	Written       []string `json:"written"`
}

// Settings は、設定の保存の応答の形にする。
func (result SaveResult) Settings() SettingsSaveResult {
	return SettingsSaveResult{TransactionID: result.TransactionID, Written: result.Written}
}

// IncludeReference は、1 個の Include 引数と、それが解決した先である。
type IncludeReference struct {
	Line      int       `json:"line"`
	Pattern   string    `json:"pattern"`
	Condition string    `json:"condition,omitempty"`
	Matches   []FileRef `json:"matches,omitempty"`
}

// FileNode は、Include graph の 1 個のファイルである。
type FileNode struct {
	File     FileRef            `json:"file"`
	Missing  bool               `json:"missing,omitempty"`
	Editable bool               `json:"editable"`
	Loads    int                `json:"loads"`
	Includes []IncludeReference `json:"includes,omitempty"`
}

// FileContents は、raw editor のための設定ファイル全体である。
type FileContents struct {
	File     FileRef `json:"file"`
	Contents string  `json:"contents"`
	Digest   string  `json:"digest"`
	Editable bool    `json:"editable"`
	Exists   bool    `json:"exists"`
}

// PendingView は、ユーザーが判断しなければならない中断された transaction である。
type PendingView struct {
	ID          string   `json:"id"`
	Operation   string   `json:"operation"`
	Status      string   `json:"status"`
	StartedAt   string   `json:"startedAt"`
	Committed   int      `json:"committed"`
	Paths       []string `json:"paths"`
	CanComplete bool     `json:"canComplete"`
}

// PendingChangesView は、中断した変更のファイルごとの変更前と変更後である（History の比べる画面）。
// HTTP の形は httpserver が api.PendingChanges に移す。
type PendingChangesView struct {
	ID    string
	Files []PendingFileChange
}

// PendingFileChange は、中断した変更のファイルひとつである。Contents が "text" のときだけ
// Before と After に中身が入る。ほかの値は中身を入れない理由（シークレット、文字でない、大きすぎる、
// Vault がロック中、読めない）か、中身を持たない操作（"none"。移動とディレクトリ）を言う。
type PendingFileChange struct {
	Path         string
	Target       string
	Action       string
	Committed    bool
	Contents     string
	BeforeExists bool
	AfterExists  bool
	Before       string
	After        string
}

// HistoryEntry は、1 個の完了した transaction である。
type HistoryEntry struct {
	ID         string   `json:"id"`
	Operation  string   `json:"operation"`
	Status     string   `json:"status"`
	StartedAt  string   `json:"startedAt"`
	FinishedAt string   `json:"finishedAt,omitempty"`
	Paths      []string `json:"paths"`
	Restorable []string `json:"restorable,omitempty"`
}

// Overview は、Connections tree と Config Explorer が必要とするすべてである。
type Overview struct {
	Entry       FileRef          `json:"entry"`
	Files       []FileNode       `json:"files"`
	Hosts       []HostEntry      `json:"hosts"`
	Groups      []GroupView      `json:"groups"`
	Metadata    Metadata         `json:"metadata"`
	Diagnostics []DiagnosticView `json:"diagnostics"`
	Notices     []Notice         `json:"notices"`
	Pending     []PendingView    `json:"pending,omitempty"`
}

type HostDetail struct {
	Form      HostForm     `json:"form"`
	Metadata  HostMetadata `json:"metadata"`
	Effective Effective    `json:"effective"`
	File      FileContents `json:"file"`
}
