package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/netaccept"
	"sshc/internal/remoteengine"
	"sshc/internal/sshclient"
)

// 実行先のセッションのポート転送。
//
// local と dynamic は、ユーザーがつなぐのはこのマシンなので、待ち受けはこのマシンの 127.0.0.1 に開く。実行先のエンジンには、
// 実行先の 127.0.0.1 の空いたポートで同じ転送を開かせ、このマシンの待ち受けに来た接続を、取り次ぎに
// 使っている SSH の接続の上で、そのポートへつなぐ。画面に出す待ち受けのアドレスは、このマシンの
// 待ち受けである。実行先のセッションは実行先の SSH の設定で開いているので、転送を接続先の設定へ
// 保存する選択は無い（その場かぎりの転送だけ）。
//
// remote の転送（接続先の SSH サーバーで待ち受ける）は、このマシンで待ち受けるものが無いので、
// 実行先のエンジンにそのまま開かせる。宛先は、このマシンで開いたセッションの転送と同じく、
// セッションを開いたエンジン（実行先）から見たホストである。

// runTargetForwardConnectionLimit は、1つの転送の待ち受けが同時に中継する接続の数の上限である。
// このマシンのローカルの転送（sshclient）と同じ値にする。
const runTargetForwardConnectionLimit = 64

// runTargetAnyFreePort は、実行先のエンジンに空いているポートで待ち受けさせる指定である。
const runTargetAnyFreePort = 0

type runTargetForwardKey struct {
	alias     string
	sessionID string
	forwardID string
}

// runTargetForwardRelay は、実行先の転送1つを、このマシンの待ち受けからつなぐ中継である。
type runTargetForwardRelay struct {
	listener net.Listener
	// remoteListen は、実行先のエンジンが転送を開いた 127.0.0.1 の待ち受けのアドレスである。転送の ID は、
	// セッションが接続し直すと pf-1 から数え直すので、同じ転送かは ID とこのアドレスの両方で見分ける。
	remoteListen string
	// shellTo は、実行先のローカルシェルのために、このマシンが開いた転送（remote_shell_forwards.go）の転送先である。
	// 実行先のエンジンはこの転送を知らない。ほかの転送では空。
	shellTo string
}

// runTargetForwardRelays は、実行先のセッションの転送ごとの、このマシンの中継の一覧である。
type runTargetForwardRelays struct {
	// starting は、転送を開く手順を1つずつにする。開いた転送は「開く前の一覧に無かったもの」で見分けるので、
	// 2つを同時に開くと互いの転送を取り違える。
	starting sync.Mutex
	mutex    sync.Mutex
	relays   map[runTargetForwardKey]runTargetForwardRelay
	// shellForwards は、ローカルシェルの転送に付けた数である。転送の ID の番号にする。
	shellForwards int
}

func newRunTargetForwardRelays() *runTargetForwardRelays {
	return &runTargetForwardRelays{relays: map[runTargetForwardKey]runTargetForwardRelay{}}
}

// add は key の中継を覚える。同じ key の前の中継（同じ ID で開き直す前の転送のもの）は閉じる。一覧から外れた
// 待ち受けは、止める操作でも実行先を外す操作でも閉じられず、実行先がもう閉じたポートへつなぎ続けるからである。
func (r *runTargetForwardRelays) add(key runTargetForwardKey, relay runTargetForwardRelay) {
	r.mutex.Lock()
	earlier, replaced := r.relays[key]
	r.relays[key] = relay
	r.mutex.Unlock()
	if replaced {
		_ = earlier.listener.Close()
	}
}

// remove は key の中継を一覧から外して、待ち受けを閉じる。
func (r *runTargetForwardRelays) remove(key runTargetForwardKey) {
	r.mutex.Lock()
	relay, found := r.relays[key]
	delete(r.relays, key)
	r.mutex.Unlock()
	if found {
		_ = relay.listener.Close()
	}
}

func (r *runTargetForwardRelays) has(alias string) bool {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	for key := range r.relays {
		if key.alias == alias {
			return true
		}
	}
	return false
}

// localListen は、key の中継が実行先の remoteListen へつなぐものなら、中継のこのマシンの側の待ち受けのアドレスを返す。
func (r *runTargetForwardRelays) localListen(key runTargetForwardKey, remoteListen string) (string, bool) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	relay, found := r.relays[key]
	if !found || relay.shellTo != "" || relay.remoteListen != remoteListen {
		return "", false
	}
	return relay.listener.Addr().String(), true
}

// keepOnly は、alias の中継のうち listening に無いもの（実行先がもう待ち受けていない転送のもの）の待ち受けを
// 閉じる。heldSessions（閉じて取り消せるあいだ持っているセッション）の中継は残す。どちらも nil なら、その
// 実行先の待ち受けをすべて閉じる。
func (r *runTargetForwardRelays) keepOnly(alias string, listening map[runTargetForwardKey]bool, heldSessions map[string]bool) {
	r.mutex.Lock()
	var gone []net.Listener
	for key, relay := range r.relays {
		if key.alias == alias && !listening[key] && !heldSessions[key.sessionID] {
			gone = append(gone, relay.listener)
			delete(r.relays, key)
		}
	}
	r.mutex.Unlock()
	for _, listener := range gone {
		_ = listener.Close()
	}
}

// rename は、from の中継を to のものにする。to の名前で残っていた中継は、設定から消した接続先のものなので閉じる。
func (r *runTargetForwardRelays) rename(from, to string) {
	r.keepOnly(to, nil, nil)
	r.mutex.Lock()
	defer r.mutex.Unlock()
	for key, relay := range r.relays {
		if key.alias != from {
			continue
		}
		delete(r.relays, key)
		key.alias = to
		r.relays[key] = relay
	}
}

// aliasServing は、listener で待ち受けている中継の、実行先の今の接続名を返す。中継をもう閉じていれば false を返す。
func (r *runTargetForwardRelays) aliasServing(listener net.Listener) (string, bool) {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	for key, relay := range r.relays {
		if relay.listener == listener {
			return key.alias, true
		}
	}
	return "", false
}

var errRunTargetForwardMissing = errors.New("the run target did not report the forward it opened")

// StartRunTargetForward は、実行先のセッションに転送を開き、このマシンの待ち受けからつなぐ。
func (h RemoteEngineHandlers) StartRunTargetForward(c *echo.Context) error {
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	sessionID, ok := identifierParam(c, "id")
	if !ok {
		return problem(c, http.StatusNotFound, "terminal_session_not_found")
	}
	var request api.StartTerminalForwardRequest
	if err := decodeJSON(c, &request); err != nil {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	checkDestination, checkOK := checkDestinationParam(c)
	if request.Kind == "remote" && !checkDestination && checkOK {
		return h.startRunTargetRemoteForward(c, alias, sessionID, request)
	}
	destination := stringValue(request.Destination)
	// 0 は、このマシンの空いているポートで待ち受ける（ターミナルの localhost のリンクを転送して開くときに使う）。
	// 転送先を確かめられるのは local の転送だけである。
	if !checkOK || (request.Kind != "local" && request.Kind != "dynamic") || request.ListenPort < 0 || request.ListenPort > 65535 ||
		len(destination) > 512 || (request.Kind == "local" && destination == "") || (request.Kind == "dynamic" && destination != "") ||
		(checkDestination && request.Kind != "local") {
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	listener, err := net.Listen("tcp", net.JoinHostPort(sshclient.LoopbackHost, strconv.Itoa(request.ListenPort)))
	if err != nil {
		return problemWith(c, http.StatusConflict, problemPayload{
			Code: "terminal_forward_bind_failed", Reason: sshclient.ListenProblem(err), Detail: boundedProblemDetail(err.Error()),
		})
	}
	h.forwards.starting.Lock()
	defer h.forwards.starting.Unlock()
	current, err := h.runTargetSessions(c.Request().Context(), alias)
	if err != nil {
		_ = listener.Close()
		return remoteEngineProblem(c, err)
	}
	if session, found := listedSession(current, sessionID); found && session.Kind == api.TerminalSessionKindShell {
		return h.startRunTargetShellForward(c, runTargetShellForward{
			alias: alias, session: session, request: request, checkDestination: checkDestination, listener: listener, listed: current,
		})
	}
	before := forwardIDs(current, sessionID)
	remoteRequest := api.StartTerminalForwardRequest{Kind: request.Kind, ListenPort: runTargetAnyFreePort, Destination: request.Destination}
	body, err := json.Marshal(remoteRequest)
	if err != nil {
		_ = listener.Close()
		return unexpectedProblem(c, "terminal_forward_failed", err)
	}
	path := "/api/v1/terminal/sessions/" + sessionID + "/forwards"
	if checkDestination {
		// 転送先へつなぐのは実行先のエンジンなので、確かめるのも実行先のエンジンである。
		path += "?checkDestination=true"
	}
	reply, err := h.Engines.CallAPI(c.Request().Context(), alias, remoteengine.APICall{
		Method: http.MethodPost, Path: path, ContentType: echo.MIMEApplicationJSON, Body: body,
	})
	if err != nil {
		_ = listener.Close()
		return remoteEngineProblem(c, err)
	}
	if reply.Status != http.StatusCreated {
		_ = listener.Close()
		return c.Blob(reply.Status, "application/problem+json", reply.Body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal(reply.Body, &listed); err != nil {
		_ = listener.Close()
		return unexpectedProblem(c, "terminal_forward_failed", err)
	}
	opened, remotePort, found := openedRunTargetForward(listed, sessionID, before)
	if !found {
		_ = listener.Close()
		return unexpectedProblem(c, "terminal_forward_failed", errRunTargetForwardMissing)
	}
	// 実行先の答えを待つあいだに接続名が変わっていれば、新しい名前で覚える。前の名前のままだと、止める操作で見つからない。
	alias = h.Engines.CurrentName(alias)
	key := runTargetForwardKey{alias: alias, sessionID: sessionID, forwardID: opened.Id}
	h.forwards.add(key, runTargetForwardRelay{listener: listener, remoteListen: opened.Listen})
	h.serveForward(listener, remotePort)
	return c.JSON(http.StatusCreated, h.withLocalListens(alias, listed))
}

// startRunTargetRemoteForward は、実行先のエンジンに remote の転送を開かせ、その答えを返す。
// 要求の検査は、転送を開く実行先のエンジンに任せる。
func (h RemoteEngineHandlers) startRunTargetRemoteForward(c *echo.Context, alias, sessionID string, request api.StartTerminalForwardRequest) error {
	body, err := json.Marshal(request)
	if err != nil {
		return unexpectedProblem(c, "terminal_forward_failed", err)
	}
	reply, err := h.Engines.CallAPI(c.Request().Context(), alias, remoteengine.APICall{
		Method: http.MethodPost, Path: "/api/v1/terminal/sessions/" + sessionID + "/forwards",
		ContentType: echo.MIMEApplicationJSON, Body: body,
	})
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	if reply.Status != http.StatusCreated {
		return c.Blob(reply.Status, "application/problem+json", reply.Body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal(reply.Body, &listed); err != nil {
		return unexpectedProblem(c, "terminal_forward_failed", err)
	}
	return c.JSON(http.StatusCreated, h.withLocalListens(alias, listed))
}

// StopRunTargetForward は、このマシンの待ち受けを閉じ、実行先の転送も止める。
func (h RemoteEngineHandlers) StopRunTargetForward(c *echo.Context) error {
	alias, ok := h.runTargetParam(c)
	if !ok {
		return problem(c, http.StatusBadRequest, "unsafe_alias")
	}
	sessionID, sessionOK := identifierParam(c, "id")
	forwardID, forwardOK := identifierParam(c, "forwardId")
	if !sessionOK || !forwardOK {
		return problem(c, http.StatusNotFound, "terminal_forward_not_found")
	}
	key := runTargetForwardKey{alias: alias, sessionID: sessionID, forwardID: forwardID}
	if h.forwards.isShellForward(key) {
		return h.stopRunTargetShellForward(c, key)
	}
	h.forwards.remove(key)
	reply, err := h.Engines.CallAPI(c.Request().Context(), alias, remoteengine.APICall{
		Method: http.MethodDelete, Path: "/api/v1/terminal/sessions/" + sessionID + "/forwards/" + forwardID,
	})
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	if reply.Status != http.StatusOK {
		return c.Blob(reply.Status, "application/problem+json", reply.Body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal(reply.Body, &listed); err != nil {
		return unexpectedProblem(c, "terminal_forward_failed", err)
	}
	return c.JSON(http.StatusOK, h.withLocalListens(alias, listed))
}

// runTargetSessions は、実行先のセッションの今の一覧を返す。読めない答えは、空の一覧にする（転送を開く前の
// 見比べに使うだけなので、断りは転送を開く要求の答えで伝わる）。
func (h RemoteEngineHandlers) runTargetSessions(ctx context.Context, alias string) (api.TerminalSessionList, error) {
	reply, err := h.Engines.CallAPI(ctx, alias, remoteengine.APICall{Method: http.MethodGet, Path: "/api/v1/terminal/sessions"})
	if err != nil {
		return api.TerminalSessionList{}, err
	}
	var listed api.TerminalSessionList
	if reply.Status != http.StatusOK || json.Unmarshal(reply.Body, &listed) != nil {
		return api.TerminalSessionList{}, nil
	}
	return listed, nil
}

// listedSession は、一覧のうち sessionID のセッションを返す。
func listedSession(listed api.TerminalSessionList, sessionID string) (api.TerminalSession, bool) {
	for _, session := range listed.Sessions {
		if session.Id == sessionID {
			return session, true
		}
	}
	return api.TerminalSession{}, false
}

// forwardIDs は、一覧の sessionID のセッションに今ある転送の ID を返す。
func forwardIDs(listed api.TerminalSessionList, sessionID string) map[string]bool {
	ids := map[string]bool{}
	session, found := listedSession(listed, sessionID)
	if !found || session.Forwards == nil {
		return ids
	}
	for _, forward := range *session.Forwards {
		ids[forward.Id] = true
	}
	return ids
}

// openedRunTargetForward は、一覧のうち before に無かった sessionID の転送と、その実行先のポートを返す。
func openedRunTargetForward(listed api.TerminalSessionList, sessionID string, before map[string]bool) (api.TerminalForward, int, bool) {
	for _, session := range listed.Sessions {
		if session.Id != sessionID || session.Forwards == nil {
			continue
		}
		for _, forward := range *session.Forwards {
			if before[forward.Id] || forward.Problem != "" {
				continue
			}
			_, port, err := net.SplitHostPort(forward.Listen)
			number, convErr := strconv.Atoi(port)
			if err != nil || convErr != nil || number < 1 || number > 65535 {
				continue
			}
			return forward, number, true
		}
	}
	return api.TerminalForward{}, 0, false
}

// serveForward は、覚えた中継の listener に来た接続を、実行先の 127.0.0.1:remotePort へつなぎ始める。
func (h RemoteEngineHandlers) serveForward(listener net.Listener, remotePort int) {
	go netaccept.Serve(listener, runTargetForwardConnectionLimit, func(local net.Conn) {
		h.relayRunTargetConnection(listener, remotePort, local)
	})
}

// relayRunTargetConnection は、このマシンの listener に来た接続を、実行先の 127.0.0.1:remotePort へつなぐ。接続名は
// 接続が来るたびに引く。転送を開いたときの接続名を使い続けると、接続名を変えたあとにその名前を別の接続先が使ったとき、
// そちらへつなぐ。
func (h RemoteEngineHandlers) relayRunTargetConnection(listener net.Listener, remotePort int, local net.Conn) {
	defer func() { _ = local.Close() }()
	alias, serving := h.forwards.aliasServing(listener)
	if !serving {
		return
	}
	remote, err := h.Engines.DialRunTargetLoopback(context.Background(), alias, remotePort)
	if err != nil {
		return
	}
	defer func() { _ = remote.Close() }()
	done := make(chan struct{}, 2)
	copyHalf := func(to, from net.Conn) {
		_, _ = io.Copy(to, from)
		if half, ok := to.(interface{ CloseWrite() error }); ok {
			_ = half.CloseWrite()
		}
		done <- struct{}{}
	}
	go copyHalf(remote, local)
	go copyHalf(local, remote)
	<-done
	<-done
}

// withLocalListens は、実行先のセッションの一覧の転送の待ち受けのアドレスを、このマシンの待ち受けに
// 替える。実行先のポートは、ユーザーがつなぐ先ではないからである。一覧は実行先のすべてのセッションを
// 含むので、実行先がもう待ち受けていない転送の中継は閉じる。実行先が閉じたポートは、実行先の別の OS
// ユーザーでも待ち受けられ、このマシンの待ち受けに来たアプリの接続をその相手へ渡してしまう。
func (h RemoteEngineHandlers) withLocalListens(alias string, listed api.TerminalSessionList) api.TerminalSessionList {
	listening := map[runTargetForwardKey]bool{}
	for index := range listed.Sessions {
		session := &listed.Sessions[index]
		if !runTargetSessionListens(*session) {
			continue
		}
		h.addShellForwards(alias, session, listening)
		if session.Forwards == nil {
			continue
		}
		for forwardIndex := range *session.Forwards {
			forward := &(*session.Forwards)[forwardIndex]
			key := runTargetForwardKey{alias: alias, sessionID: session.Id, forwardID: forward.Id}
			if local, ok := h.forwards.localListen(key, forward.Listen); ok {
				listening[key] = true
				forward.Listen = local
			}
		}
	}
	h.forwards.keepOnly(alias, listening, closedSessionIDs(listed))
	return listed
}

// closedSessionIDs は、実行先が閉じたが、取り消せるあいだ持っているセッションの ID である。そのセッションの転送は
// 実行先でまだ待ち受けているので、このマシンの中継も残し、取り消したときに同じポートで使えるようにする。
func closedSessionIDs(listed api.TerminalSessionList) map[string]bool {
	closed := map[string]bool{}
	if listed.Closed == nil {
		return closed
	}
	for _, session := range *listed.Closed {
		closed[session.Id] = true
	}
	return closed
}

// runTargetSessionListens は、実行先のセッションの転送が待ち受けているかを返す。接続が終わったセッション
// （シェルの終了、接続し直しの途中）は、転送の待ち受けを閉じたあとも、その転送を一覧に残す。
func runTargetSessionListens(session api.TerminalSession) bool {
	return session.State == api.TerminalSessionStateConnected && session.Exited == nil
}

// forwardWithLocalListens は、このマシンが中継している転送のある実行先へ、ブラウザの要求を取り次ぐ。
// 答えがセッションの一覧なら、転送の待ち受けのアドレスをこのマシンの待ち受けに替えて返す。
func (h RemoteEngineHandlers) forwardWithLocalListens(c *echo.Context, alias, remotePath string) error {
	// 中継の無い実行先への取り次ぎ（remoteengine.ForwardAPI）と同じ要求を送り、同じ断り方をする。
	call, err := remoteengine.ForwardedCall(c.Request(), remotePath)
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	reply, err := h.Engines.CallAPI(c.Request().Context(), alias, call)
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	succeeded := reply.Status >= http.StatusOK && reply.Status < http.StatusMultipleChoices
	if listed, ok := sessionListAnswer(remotePath, reply.Body); succeeded && ok {
		return c.JSON(reply.Status, h.withLocalListens(alias, listed))
	}
	if len(reply.Body) == 0 {
		return c.NoContent(reply.Status)
	}
	return c.Blob(reply.Status, reply.ContentType, reply.Body)
}

// sessionListAnswer は、remotePath の答えがセッションの一覧なら、それを返す。開き直しの申し出
// （/terminal/restore）も sessions を持つが、要素の形が違う。それを一覧として読むと、項目が落ち、
// 転送の待ち受けまで閉じてしまうので、セッションの受け口の答えで、形が正確に合うものだけを読む。
func sessionListAnswer(remotePath string, body []byte) (api.TerminalSessionList, bool) {
	var listed api.TerminalSessionList
	if !strings.HasPrefix(remotePath, "/api/v1/terminal/sessions") {
		return listed, false
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&listed) != nil || listed.Sessions == nil {
		return listed, false
	}
	return listed, true
}
