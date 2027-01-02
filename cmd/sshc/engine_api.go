package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"

	"sshc/internal/api"
	"sshc/internal/handoff"
	"sshc/internal/httpserver"
	"sshc/internal/strictjson"
)

const (
	maxEngineAPIResponse = 2 << 20
	engineAPITimeout     = 30 * time.Minute
	engineCloseTimeout   = 5 * time.Second
)

var (
	errEngineIdentityMismatch = errors.New("running engine identity does not match its handoff")
	errEngineUnproven         = errors.New("the process at the engine address did not prove it holds the handoff secret")
	errEngineVaultMissing     = errors.New("the running engine has no vault")
	errEngineVaultLocked      = errors.New("the running engine vault is locked")
	errEngineInvalidResponse  = errors.New("the running engine returned an invalid response")
	errEngineResponseTooLarge = errors.New("the running engine response is too large")
)

// engineProblem is a sanitized, stable failure from the running engine. It
// intentionally excludes response messages and transport text because either
// can reflect a request credential or secret payload.
type engineProblem struct {
	Status         int
	Code           string
	Retryable      bool
	OutcomeUnknown bool
	// Field・Reason・Limit は、engine が決まった語で返す、断った項目と理由である。スニペットの変数の名前のほかに、
	// ユーザーの入力は含まない。シークレットも含まない。
	Field  string
	Reason string
	Limit  int
	cause  error

	// Line と Directive は、設定ファイル（OpenVPN の .ovpn）の中で断った行と指示である。
	Line      int
	Directive string
}

// isEngineProblem は、err がエンジンの code の失敗かを返す。
func isEngineProblem(err error, code string) bool {
	var problem engineProblem
	return errors.As(err, &problem) && problem.Code == code
}

func (problem engineProblem) Error() string {
	if problem.Status != 0 {
		return fmt.Sprintf("engine request failed (status %d, code %s)", problem.Status, problem.Code)
	}
	return fmt.Sprintf("engine request failed (code %s)", problem.Code)
}

func (problem engineProblem) Unwrap() error { return problem.cause }

type engineAPI struct {
	origin string
	secret string
	cookie http.Cookie
	csrf   string
	client *http.Client

	closeMutex sync.Mutex
	closed     bool
}

// fetchEngineStatus は、handoff が示す engine に path（/cli/status または
// /cli/vault/status）で状態を尋ね、応答が handoff と同じ engine のものであることを
// 確かめてから返す。status、vault、connect、service のどの処理もここを通る。
func fetchEngineStatus(ctx context.Context, client *http.Client, found handoff.Handoff, path string) (handoff.EngineStatus, error) {
	var wire handoff.EngineStatusWire
	err := newHandoffEndpoint(found, client).exchange(ctx,
		handoffCall{method: http.MethodGet, path: path}, handoffAnswer{status: http.StatusOK, into: &wire})
	if err != nil {
		return handoff.EngineStatus{}, err
	}
	status, err := wire.Status()
	if err != nil {
		return handoff.EngineStatus{}, errEngineInvalidResponse
	}
	if status.Owner != found.Owner || status.Version != found.Version || status.ProtocolVersion != found.ProtocolVersion {
		return handoff.EngineStatus{}, errEngineIdentityMismatch
	}
	return status, nil
}

// openEngineAPI validates one exact handoff and engine before minting a
// command-scoped normal API session. It never rereads the handoff mid-command.
func openEngineAPI(ctx context.Context, stateDir string, base *http.Client) (*engineAPI, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	found, err := verifiedHandoff(ctx, stateDir, base)
	if err != nil {
		return nil, asEngineUnreachable(ctx, err)
	}
	client := engineCommandClient(base)

	status, err := fetchEngineStatus(ctx, client, found, httpserver.StatusPath)
	if err != nil {
		return nil, asEngineUnreachable(ctx, err)
	}
	if !status.Vault {
		return nil, errEngineVaultMissing
	}
	if !status.Unlocked {
		return nil, errEngineVaultLocked
	}

	response, err := newHandoffEndpoint(found, client).send(ctx,
		handoffCall{method: http.MethodPost, path: httpserver.CLISessionPath})
	if err != nil {
		return nil, err
	}
	if response.StatusCode != http.StatusOK {
		return nil, decodeEngineProblem(response)
	}
	cookies := response.Cookies()
	body, err := readAndCloseBounded(response, maxEngineAPIResponse, errEngineInvalidResponse, errEngineResponseTooLarge)
	if err != nil {
		clear(body)
		if ctx.Err() != nil {
			return nil, transportProblem(ctx.Err(), false)
		}
		return nil, err
	}
	credentials, err := handoff.ReadSessionAnswer(body, cookies)
	clear(body)
	if err != nil {
		if credentials.Cookie != "" {
			// 受け取れた cookie のセッションは、使わずに返す。
			partial := &engineAPI{origin: found.URL, secret: found.Secret, cookie: sessionCookie(credentials.Cookie), client: client}
			_ = partial.Close()
		}
		if ctx.Err() != nil {
			return nil, transportProblem(ctx.Err(), false)
		}
		return nil, errEngineInvalidResponse
	}
	return &engineAPI{
		origin: found.URL,
		secret: found.Secret,
		cookie: sessionCookie(credentials.Cookie),
		csrf:   credentials.CSRF,
		client: client,
	}, nil
}

// sessionCookie is the cookie that carries a borrowed API session on each later request.
func sessionCookie(value string) http.Cookie {
	return http.Cookie{Name: handoff.SessionCookie, Value: value}
}

func engineCommandClient(base *http.Client) *http.Client {
	client := noRedirectClient(base)
	client.Timeout = engineAPITimeout
	return client
}

func noRedirectClient(base *http.Client) *http.Client {
	if base == nil {
		base = http.DefaultClient
	}
	cloned := *base
	cloned.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return &cloned
}

func (engine *engineAPI) getJSON(ctx context.Context, path string, target any) error {
	return engine.exchange(ctx, engineCall{method: http.MethodGet, path: path, into: target})
}

func (engine *engineAPI) sendJSON(
	ctx context.Context, method, path string, value, target any,
) error {
	return engine.sendJSONWithAction(ctx, method, path, "", value, target)
}

func (engine *engineAPI) sendJSONWithAction(
	ctx context.Context, method, path, actionToken string, value, target any,
) error {
	var payload []byte
	var err error
	if value != nil {
		payload, err = json.Marshal(value)
		if err != nil {
			return errEngineInvalidResponse
		}
	}
	defer clear(payload)
	var body io.Reader
	if payload != nil {
		body = &oneShotSecretPayload{body: payload}
	}
	return engine.exchange(ctx, engineCall{method: method, path: path, actionToken: actionToken, body: body, into: target})
}

// sendSecretJSON takes ownership of payload and zeroes it on every exit. The
// one-shot reader deliberately has no GetBody, preventing transparent replay.
//
// The secret was usually typed after openEngineAPI proved the engine, and the
// engine may have exited and another process taken its port meanwhile, so the
// engine proves itself again right before the secret leaves.
func (engine *engineAPI) sendSecretJSON(
	ctx context.Context, method, path string, payload []byte, target any,
) error {
	defer clear(payload)
	handoffToProve := handoff.Handoff{URL: engine.origin, Secret: engine.secret}
	if err := proveEngine(ctx, handoffToProve, engine.client); err != nil {
		return err
	}
	var body io.Reader
	if payload != nil {
		body = &oneShotSecretPayload{body: payload}
	}
	return engine.exchange(ctx, engineCall{method: method, path: path, body: body, into: target})
}

// engineCall は、借りたセッションで送る JSON の API の要求 1 回と、応答の読み方である。
type engineCall struct {
	method string
	path   string
	// actionToken は、確認の要る操作の一回限りの token である。空なら付けない。
	actionToken string
	// body は JSON として送る本文である。nil なら本文を付けない。
	body io.Reader
	// into は応答の JSON を読む先である。nil なら本文が空であることだけを確かめる。
	into any
	// limit は into へ読む本文の上限である。0 なら maxEngineAPIResponse を使う。
	limit int
}

// exchange は要求を送り、成功の応答を読む。断られたときは engineProblem を返す。
func (engine *engineAPI) exchange(ctx context.Context, call engineCall) error {
	request, err := http.NewRequestWithContext(ctx, call.method, engine.origin+call.path, call.body)
	if err != nil {
		return errEngineInvalidResponse
	}
	request.AddCookie(&engine.cookie)
	request.Header.Set(httpserver.CSRFHeader, engine.csrf)
	request.Header.Set("Sec-Fetch-Site", "same-origin")
	if call.actionToken != "" {
		request.Header.Set(httpserver.ActionHeader, call.actionToken)
	}
	mutation := call.method != http.MethodGet && call.method != http.MethodHead
	if mutation {
		request.Header.Set("Origin", engine.origin)
	}
	if call.body != nil {
		request.Header.Set("Content-Type", "application/json")
	}

	response, err := engine.client.Do(request)
	if err != nil {
		if response != nil {
			discardEngineResponse(response)
		}
		return transportProblem(err, mutation)
	}
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		return decodeEngineProblem(response)
	}
	if call.into == nil {
		return consumeEngineResponse(response, mutation)
	}
	limit := call.limit
	if limit == 0 {
		limit = maxEngineAPIResponse
	}
	if err := decodeBoundedJSONResponse(response, call.into, limit); err != nil {
		if ctx.Err() != nil {
			return transportProblem(ctx.Err(), mutation)
		}
		return responseProblem(err, response.StatusCode, mutation)
	}
	return nil
}

// doRaw sends or receives a streaming API body. Successful callers own the
// response body; failures are reduced to the same sanitized engineProblem used
// by JSON commands so file contents and request URLs never reach diagnostics.
func (engine *engineAPI) doRaw(
	ctx context.Context, method, path, contentType string, body io.Reader,
) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, method, engine.origin+path, body)
	if err != nil {
		return nil, errEngineInvalidResponse
	}
	request.AddCookie(&engine.cookie)
	request.Header.Set(httpserver.CSRFHeader, engine.csrf)
	request.Header.Set("Sec-Fetch-Site", "same-origin")
	mutation := method != http.MethodGet && method != http.MethodHead
	if mutation {
		request.Header.Set("Origin", engine.origin)
	}
	if contentType != "" {
		request.Header.Set("Content-Type", contentType)
	}
	// A file transfer may legitimately take longer than the JSON command
	// timeout. Its context (including Ctrl+C) owns cancellation instead.
	client := *engine.client
	client.Timeout = 0
	response, err := client.Do(request)
	if err != nil {
		if response != nil {
			discardEngineResponse(response)
		}
		return nil, transportProblem(err, mutation)
	}
	if response.StatusCode < http.StatusOK || response.StatusCode >= http.StatusMultipleChoices {
		return nil, decodeEngineProblem(response)
	}
	return response, nil
}

func (engine *engineAPI) issueAction(
	ctx context.Context, kind, target string,
) (api.IssueActionResponse, error) {
	var answer api.IssueActionResponse
	err := engine.sendJSON(ctx, http.MethodPost, "/api/v1/actions", api.IssueActionRequest{
		Kind: kind, Target: target,
	}, &answer)
	if err != nil {
		return api.IssueActionResponse{}, err
	}
	if answer.Token == "" || answer.ExpiresAt == "" {
		return api.IssueActionResponse{}, errEngineInvalidResponse
	}
	return answer, nil
}

// Close best-effort revokes the command session. It is safe to call more than
// once; only the first call reaches the engine.
func (engine *engineAPI) Close() error {
	if engine == nil {
		return nil
	}
	engine.closeMutex.Lock()
	defer engine.closeMutex.Unlock()
	if engine.closed {
		return nil
	}
	engine.closed = true
	defer func() {
		engine.secret = ""
		engine.csrf = ""
		engine.cookie.Value = ""
	}()

	ctx, cancel := context.WithTimeout(context.Background(), engineCloseTimeout)
	defer cancel()
	endpoint := newHandoffEndpoint(handoff.Handoff{URL: engine.origin, Secret: engine.secret}, engine.client)
	response, err := endpoint.send(ctx, handoffCall{
		method: http.MethodDelete, path: httpserver.CLISessionPath, sessionCookie: &engine.cookie,
	})
	if err != nil {
		return err
	}
	if response.StatusCode != http.StatusNoContent {
		return decodeEngineProblem(response)
	}
	return consumeEngineResponse(response, false)
}

type oneShotSecretPayload struct {
	body   []byte
	offset int
}

func (reader *oneShotSecretPayload) Read(destination []byte) (int, error) {
	if reader.offset >= len(reader.body) {
		return 0, io.EOF
	}
	written := copy(destination, reader.body[reader.offset:])
	reader.offset += written
	return written, nil
}

func decodeEngineJSONResponse(response *http.Response, target any) error {
	return decodeBoundedJSONResponse(response, target, maxEngineAPIResponse)
}

// decodeBoundedJSONResponse は本文を limit まで読んで閉じ、1 つの JSON 文書として厳しく読む。
// 読んだ bytes は、成功しても失敗しても消す。
func decodeBoundedJSONResponse(response *http.Response, target any, limit int) error {
	body, err := readAndCloseBounded(response, limit, errEngineInvalidResponse, errEngineResponseTooLarge)
	defer clear(body)
	if err != nil {
		return err
	}
	if err := strictjson.Decode(body, target); err != nil {
		return errEngineInvalidResponse
	}
	return nil
}

func consumeEngineResponse(response *http.Response, mutation bool) error {
	if err := readEmptyResponse(response, maxEngineAPIResponse); err != nil {
		return responseProblem(err, response.StatusCode, mutation)
	}
	return nil
}

// readEmptyResponse は本文を limit まで読んで閉じ、空白のほかに何も無いことを確かめる。
func readEmptyResponse(response *http.Response, limit int) error {
	body, err := readAndCloseBounded(response, limit, errEngineInvalidResponse, errEngineResponseTooLarge)
	defer clear(body)
	if err != nil {
		return err
	}
	if len(bytes.TrimSpace(body)) != 0 {
		return errEngineInvalidResponse
	}
	return nil
}

func readAndCloseEngineResponse(response *http.Response) ([]byte, error) {
	return readAndCloseBounded(response, maxEngineAPIResponse, errEngineInvalidResponse, errEngineResponseTooLarge)
}

// readAndCloseBounded は本文を limit まで読んで閉じる。超過も読めない本文も呼び出し側の
// 固定 error で返し、読み込んだ bytes は失敗したときに消す。
func readAndCloseBounded(response *http.Response, limit int, invalid, tooLarge error) ([]byte, error) {
	if response == nil || response.Body == nil {
		return nil, invalid
	}
	defer func() { _ = response.Body.Close() }()
	body, err := io.ReadAll(io.LimitReader(response.Body, int64(limit)+1))
	if err != nil {
		clear(body)
		return nil, invalid
	}
	if len(body) > limit {
		clear(body)
		return nil, tooLarge
	}
	return body, nil
}

func discardEngineResponse(response *http.Response) {
	body, _ := readAndCloseEngineResponse(response)
	clear(body)
}

func decodeEngineProblem(response *http.Response) error {
	status := 0
	if response != nil {
		status = response.StatusCode
	}
	body, err := readAndCloseEngineResponse(response)
	defer clear(body)
	decoded := engineProblem{Status: status, Code: "http_error", Retryable: retryableStatus(status)}
	if err == nil {
		if problem, ok := parseProblemBody(body); ok {
			decoded.Code = problem.Code
			decoded.Field = valueOrZero(problem.Field)
			decoded.Reason = valueOrZero(problem.Reason)
			decoded.Limit = valueOrZero(problem.Limit)
			decoded.Line = valueOrZero(problem.Line)
			decoded.Directive = valueOrZero(problem.Directive)
		}
	} else if errors.Is(err, errEngineResponseTooLarge) {
		decoded.Code = "response_too_large"
	}
	return decoded
}

// parseProblemBody は、engine の拒否の本文を、code を持つ api.Problem ちょうど 1 つと
// して読む。知らない項目や後ろに続く値があれば、読めなかったものとする。
func parseProblemBody(body []byte) (api.Problem, bool) {
	var problem api.Problem
	if err := strictjson.Decode(body, &problem); err != nil || problem.Code == "" {
		return api.Problem{}, false
	}
	return problem, true
}

func responseProblem(err error, status int, mutation bool) error {
	code := "invalid_response"
	if errors.Is(err, errEngineResponseTooLarge) {
		code = "response_too_large"
	}
	return engineProblem{
		Status: status, Code: code, Retryable: false, OutcomeUnknown: mutation,
	}
}

// transportErrorCode は、engine の応答を得られなかったことを表す engineProblem の Code。
const transportErrorCode = "transport_error"

func transportProblem(err error, mutation bool) error {
	problem := engineProblem{Code: transportErrorCode, Retryable: true, OutcomeUnknown: mutation}
	switch {
	case errors.Is(err, context.Canceled):
		problem.Retryable = false
		problem.cause = context.Canceled
	case errors.Is(err, context.DeadlineExceeded):
		problem.cause = context.DeadlineExceeded
	}
	return problem
}

func retryableStatus(status int) bool {
	return status == http.StatusRequestTimeout || status == http.StatusTooEarly ||
		status == http.StatusTooManyRequests || status >= http.StatusInternalServerError
}

// valueOrZero は、省略できる項目を、省略されていればゼロ値として読む。
func valueOrZero[T any](value *T) T {
	var zero T
	if value == nil {
		return zero
	}
	return *value
}
