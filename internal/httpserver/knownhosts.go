package httpserver

import (
	"context"
	"errors"
	"net/http"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/knownhosts"
	"sshc/internal/session"
	"sshc/internal/validate"
)

// maxDeleteTargets は一度の削除リクエストの上限を定める。
const maxDeleteTargets = 256

// problemKnownHostsSymlink は、known_hosts がシンボリックリンクのため、sshc が
// 読み書きしないことを表す語である。Known Hosts 画面の操作と、新しいホストの鍵を
// 保存できずに失敗した接続の両方が使う。鍵は ssh で一度接続すれば登録できる。
const problemKnownHostsSymlink = "known_hosts_symlink"

// KnownHostsHandlers は known_hosts の検索と保守を公開する。
type KnownHostsHandlers struct {
	Service *knownhosts.Service
	Actions ActionHandlers
	// ConnectionNames は、保存した接続先と、その鍵が known_hosts で探される名前を返す。
	// 一覧の各エントリに、どの接続先の鍵かを添えるのと、添えた名前で絞り込むのに使う。
	// nil なら添えない。
	ConnectionNames func() ([]knownhosts.ConnectionName, error)
}

func registerKnownHostsRoutes(engine *echo.Echo, handlers KnownHostsHandlers) {
	engine.GET("/api/v1/known-hosts", handlers.List)
	engine.POST("/api/v1/known-hosts/delete", handlers.Delete)
	engine.POST("/api/v1/known-hosts/scan", handlers.Scan)
	engine.POST("/api/v1/known-hosts/add", handlers.Add)
}

// addKnownHostsActions はこのサブシステムが持つ確認を登録する。
//
// ファイルへの変更はその時点の内容に紐づくため、確認とリクエ
// ストの間に編集が入るとトークンは無効になる。一方スキャンは
// ディスク上の何も変えず、スキャン対象のホストの方に紐づく。
// 留め金として意味を持つのは、その対象だけだからだ。
func addKnownHostsActions(registry actionRegistry, service *knownhosts.Service) {
	fileEvidence := func(context.Context, string) (string, error) { return service.Evidence() }
	for _, kind := range []string{session.ActionKnownHostsDelete, session.ActionKnownHostsAdd} {
		registry[kind] = actionKind{evidence: fileEvidence, fail: knownHostsProblem}
	}
	registry[session.ActionKnownHostsScan] = actionKind{
		evidence: func(_ context.Context, target string) (string, error) {
			if err := validate.Hostname(target); err != nil {
				return "", err
			}
			return knownhosts.ContentDigest([]byte(target)), nil
		},
		fail: knownHostsProblem,
	}
}

func knownHostsProblem(c *echo.Context, err error) error {
	switch {
	case errors.Is(err, knownhosts.ErrEntryChanged):
		return problem(c, http.StatusConflict, "entry_changed")
	case errors.Is(err, knownhosts.ErrNoSuchEntry):
		return problem(c, http.StatusNotFound, "not_found")
	case errors.Is(err, knownhosts.ErrUnverifiedCandidate):
		return problem(c, http.StatusConflict, "unverified_candidate")
	case errors.Is(err, knownhosts.ErrUnsupportedKeyType):
		return problem(c, http.StatusBadRequest, "unsupported_key_type")
	case errors.Is(err, knownhosts.ErrInvalidKey):
		return problem(c, http.StatusBadRequest, "invalid_key")
	case errors.Is(err, validate.ErrUnsafeHostname):
		return problem(c, http.StatusBadRequest, "unsafe_hostname")
	case errors.Is(err, validate.ErrUnsafePort):
		return problem(c, http.StatusBadRequest, "unsafe_port")
	case errors.Is(err, knownhosts.ErrSymlinkPath):
		// ほかの設定ファイルがシンボリックリンクのとき（path_not_editable）と同じ 403。
		return problem(c, http.StatusForbidden, problemKnownHostsSymlink)
	}
	if knownhosts.IsExternalChange(err) {
		return problem(c, http.StatusConflict, "external_change")
	}
	if refusal, ok := boundaryRefusalFor(err); ok {
		return writeProblemReply(c, refusal)
	}
	return unexpectedProblem(c, "known_hosts_failed", err)
}

// problemHostKeysNotCollected は、接続先からホスト鍵を受け取れず、理由も見分けられなかったことを表す。
const problemHostKeysNotCollected = "host_keys_not_collected"

// knownHostsScanProblem は、スキャンの失敗を応答に変える。接続先から鍵を受け取れないのは、相手かネットワークの都合で
// sshc の不具合ではない。500 にすると画面が理由を言えないので、422 とターミナルの接続の失敗と同じ語で返す。
func knownHostsScanProblem(c *echo.Context, err error) error {
	if !errors.Is(err, knownhosts.ErrHostKeysNotCollected) {
		return knownHostsProblem(c, err)
	}
	if code, known := knownConnectFailure(err); known {
		return problem(c, http.StatusUnprocessableEntity, code)
	}
	// 画面が理由を言えない失敗は、調べられるようにログへ残す。
	return unexpectedReply(c, problemReply{status: http.StatusUnprocessableEntity, code: problemHostKeysNotCollected}, err)
}

// maxKnownHostsQueryLength は、known_hosts の一覧を絞り込む検索語の上限。
// 検索語はホスト・鍵種別・フィンガープリント・コメント・接続先の alias のどれにも
// 当たるので、alias の上限とは別に持つ。
const maxKnownHostsQueryLength = 255

// List はクエリに合致するエントリを返す。読むだけなので、
// 確認は要らない。
func (h KnownHostsHandlers) List(c *echo.Context) error {
	query := c.Request().URL.Query().Get("query")
	if len(query) > maxKnownHostsQueryLength {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	names := h.connectionNames()
	listing, err := h.Service.Listing(query, names)
	if err != nil {
		return knownHostsProblem(c, err)
	}

	response := api.KnownHostsResponse{
		Path:    listing.Path,
		Entries: make([]api.KnownHostEntry, 0, len(listing.Lines)),
	}
	for _, line := range listing.Lines {
		var aliases *[]string
		if matched := line.Entry.AliasesAmong(names); len(matched) > 0 {
			aliases = &matched
		}
		response.Entries = append(response.Entries, api.KnownHostEntry{
			Aliases:     aliases,
			Line:        line.Number,
			Digest:      knownhosts.ContentDigest([]byte(line.Raw)),
			Marker:      line.Entry.Marker,
			Hosts:       line.Entry.Hosts,
			Hashed:      line.Entry.Hashed,
			KeyType:     line.Entry.KeyType,
			Fingerprint: line.Entry.Fingerprint,
			Comment:     line.Entry.Comment,
		})
	}
	return c.JSON(http.StatusOK, response)
}

// connectionNames は、一覧に添える接続先の名前を返す。設定が読めないときは添えずに
// 一覧だけを返す。名前は手がかりで、known_hosts の保守はそれ無しでもできる。
func (h KnownHostsHandlers) connectionNames() []knownhosts.ConnectionName {
	if h.ConnectionNames == nil {
		return nil
	}
	names, err := h.ConnectionNames()
	if err != nil {
		return nil
	}
	return names
}

// Delete はトランザクションマネージャ経由で確認済みのエントリを削除する。
func (h KnownHostsHandlers) Delete(c *echo.Context) error {
	var request api.KnownHostsDeleteRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if len(request.Entries) == 0 || len(request.Entries) > maxDeleteTargets {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if allowed, response := h.Actions.consume(c, session.ActionKnownHostsDelete, h.Service.Path()); !allowed {
		return response
	}

	targets := make([]knownhosts.Target, 0, len(request.Entries))
	for _, entry := range request.Entries {
		targets = append(targets, knownhosts.Target{Line: entry.Line, Digest: entry.Digest})
	}
	result, err := h.Service.Delete(targets)
	if err != nil {
		return knownHostsProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.KnownHostsChangeResponse{Changed: true, TransactionId: result.ID})
}

// Scan はホストの鍵を ssh-keyscan に尋ねる。候補はすべて未検証である。
func (h KnownHostsHandlers) Scan(c *echo.Context) error {
	var request api.KnownHostsScanRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if err := validate.Hostname(request.Host); err != nil {
		return problem(c, http.StatusBadRequest, "unsafe_hostname")
	}
	if err := validate.Port(request.Port); err != nil {
		return problem(c, http.StatusBadRequest, "unsafe_port")
	}
	if allowed, response := h.Actions.consume(c, session.ActionKnownHostsScan, request.Host); !allowed {
		return response
	}

	candidates, err := h.Service.Scan(c.Request().Context(), request.Host, request.Port)
	if err != nil {
		return knownHostsScanProblem(c, err)
	}
	response := api.KnownHostsScanResponse{
		Notice:     knownhosts.UnverifiedNotice,
		Candidates: make([]api.KnownHostCandidate, 0, len(candidates)),
	}
	for _, candidate := range candidates {
		response.Candidates = append(response.Candidates, api.KnownHostCandidate{
			Host:        candidate.Host,
			Port:        candidate.Port,
			KeyType:     candidate.KeyType,
			Key:         candidate.Key,
			Fingerprint: candidate.Fingerprint,
			// 常に false 以外にはならない。スキャンは身元を証明できない。
			Verified: candidate.Verified,
		})
	}
	return c.JSON(http.StatusOK, response)
}

// Add は証明されたか明示的に了承された後、ホスト鍵を 1 つ書き込む。
func (h KnownHostsHandlers) Add(c *echo.Context) error {
	var request api.KnownHostsAddRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if err := validate.Hostname(request.Host); err != nil {
		return problem(c, http.StatusBadRequest, "unsafe_hostname")
	}
	if err := validate.Port(request.Port); err != nil {
		return problem(c, http.StatusBadRequest, "unsafe_port")
	}
	if allowed, response := h.Actions.consume(c, session.ActionKnownHostsAdd, request.Host); !allowed {
		return response
	}

	result, err := h.Service.Add(knownhosts.Candidate{
		Host:    request.Host,
		Port:    request.Port,
		KeyType: request.KeyType,
		Key:     request.Key,
	}, request.ExpectedFingerprint, request.Acknowledged)
	if err != nil {
		return knownHostsProblem(c, err)
	}
	return c.JSON(http.StatusOK, api.KnownHostsChangeResponse{Changed: result.ID != "", TransactionId: result.ID})
}
