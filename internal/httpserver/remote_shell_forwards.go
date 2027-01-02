package httpserver

import (
	"cmp"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"slices"
	"strconv"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/netaccept"
	"sshc/internal/remoteengine"
	"sshc/internal/sshclient"
)

// リモートセッションのローカルシェルの転送。
//
// 実行先のローカルシェルは SSH の接続を持たないので、実行先のエンジンは転送を開けない。ターミナルに出た localhost の
// リンク（実行先で動く開発サーバーなど）を転送して開くため、このマシンのエンジンが 127.0.0.1 で待ち受け、取り次ぎに
// 使っている SSH の接続で、実行先の 127.0.0.1 の同じポートへつなぐ。宛先は実行先のループバックだけにする。
// 実行先のエンジンはこの転送を知らないので、セッションの一覧には、このマシンが足して返す。セッションが終わるか
// 一覧から消えたら、ほかの転送と同じく待ち受けを閉じる（withLocalListens）。

// shellForwardIDPrefix は、ローカルシェルの転送の ID の頭である。実行先のエンジンの転送（pf-1 など）と重ならない。
const shellForwardIDPrefix = "local-"

// shellForwardHosts は、ローカルシェルの転送で宛先に書けるホストである。どちらも実行先の 127.0.0.1 へつなぐ
// （DialRunTargetLoopback）。
var shellForwardHosts = map[string]bool{"localhost": true, sshclient.LoopbackHost: true}

// runTargetShellForward は、実行先のローカルシェルに開く転送の要求と、そのために開いたこのマシンの待ち受けである。
type runTargetShellForward struct {
	runTarget string
	session   api.TerminalSession
	request   api.StartTerminalForwardRequest
	// checkDestination は、開く前に、実行先の 127.0.0.1 のそのポートへ1度つないでみることを表す。
	checkDestination bool
	listener         net.Listener
	// listed は、要求を受けた時点の実行先のセッションの一覧で、答えに使う。
	listed api.TerminalSessionList
}

// startRunTargetShellForward は、実行先のローカルシェルの転送を、このマシンの待ち受けから開く。
func (h RemoteEngineHandlers) startRunTargetShellForward(c *echo.Context, forward runTargetShellForward) error {
	destination := stringValue(forward.request.Destination)
	port, ok := shellForwardPort(destination)
	if forward.request.Kind != "local" || !ok {
		_ = forward.listener.Close()
		return problem(c, http.StatusBadRequest, "invalid_request")
	}
	if !runTargetSessionListens(forward.session) {
		_ = forward.listener.Close()
		return problem(c, http.StatusConflict, "terminal_forward_unavailable")
	}
	if forward.checkDestination {
		if err := h.checkRunTargetLoopback(c, forward.runTarget, port); err != nil {
			_ = forward.listener.Close()
			return problemWith(c, http.StatusConflict, problemPayload{
				Code: "terminal_forward_unreachable", Reason: sshclient.ForwardDialProblem(err), Detail: boundedProblemDetail(err.Error()),
			})
		}
	}
	h.forwards.addShellForward(runTargetShellRelay{runTarget: forward.runTarget, sessionID: forward.session.Id, destination: destination, listener: forward.listener})
	runTarget := forward.runTarget
	go netaccept.Serve(forward.listener, runTargetForwardConnectionLimit, func(local net.Conn) {
		h.relayRunTargetConnection(runTarget, port, local)
	})
	return c.JSON(http.StatusCreated, h.withLocalListens(runTarget, forward.listed))
}

// checkRunTargetLoopback は、取り次ぎに使っている SSH の接続で、実行先の 127.0.0.1 の port へ1度つないでみて、
// すぐ閉じる。つなげなかった理由を返す。
func (h RemoteEngineHandlers) checkRunTargetLoopback(c *echo.Context, runTarget string, port int) error {
	connection, err := h.Engines.DialRunTargetLoopback(c.Request().Context(), runTarget, port)
	if err != nil {
		return err
	}
	return connection.Close()
}

// stopRunTargetShellForward は、ローカルシェルの転送の待ち受けを閉じ、今の一覧を返す。実行先のエンジンには頼まない。
// 一覧を読めなかったときは、その断りをそのまま返す。読めない一覧を withLocalListens に渡すと、その実行先のほかの
// 転送の待ち受けまで閉じてしまう。
func (h RemoteEngineHandlers) stopRunTargetShellForward(c *echo.Context, key runTargetForwardKey) error {
	h.forwards.remove(key)
	reply, err := h.Engines.CallAPI(c.Request().Context(), key.runTarget, remoteengine.APICall{Method: http.MethodGet, Path: "/api/v1/terminal/sessions"})
	if err != nil {
		return remoteEngineProblem(c, err)
	}
	if reply.Status != http.StatusOK {
		return c.Blob(reply.Status, "application/problem+json", reply.Body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal(reply.Body, &listed); err != nil || listed.Sessions == nil {
		return unexpectedProblem(c, "terminal_forward_failed", errRunTargetListUnreadable)
	}
	return c.JSON(http.StatusOK, h.withLocalListens(key.runTarget, listed))
}

var errRunTargetListUnreadable = errors.New("the run target answered with a session list this machine cannot read")

// addShellForwards は、session のローカルシェルの転送を、一覧の転送に足し、listening に載せる。
func (h RemoteEngineHandlers) addShellForwards(runTarget string, session *api.TerminalSession, listening map[runTargetForwardKey]bool) {
	shown := h.forwards.shellForwardsOf(runTarget, session.Id)
	if len(shown) == 0 {
		return
	}
	forwards := []api.TerminalForward{}
	if session.Forwards != nil {
		forwards = *session.Forwards
	}
	for _, forward := range shown {
		listening[runTargetForwardKey{runTarget: runTarget, sessionID: session.Id, forwardID: forward.Id}] = true
		forwards = append(forwards, forward)
	}
	session.Forwards = &forwards
}

// shellForwardPort は、宛先（localhost:5173 の形）が実行先のループバックを指していれば、そのポートを返す。
func shellForwardPort(destination string) (int, bool) {
	host, portText, err := net.SplitHostPort(destination)
	if err != nil || !shellForwardHosts[host] {
		return 0, false
	}
	port, err := strconv.Atoi(portText)
	if err != nil || port < 1 || port > 65535 {
		return 0, false
	}
	return port, true
}

// runTargetShellRelay は、ローカルシェルの転送1つの、このマシンの待ち受けである。
type runTargetShellRelay struct {
	runTarget, sessionID, destination string
	listener                          net.Listener
}

// addShellForward は、ローカルシェルの転送を覚え、ID を付ける。
func (r *runTargetForwardRelays) addShellForward(relay runTargetShellRelay) {
	r.mutex.Lock()
	r.shellForwards++
	key := runTargetForwardKey{runTarget: relay.runTarget, sessionID: relay.sessionID, forwardID: shellForwardIDPrefix + strconv.Itoa(r.shellForwards)}
	r.relays[key] = runTargetForwardRelay{listener: relay.listener, shellTo: relay.destination}
	r.mutex.Unlock()
}

// isShellForward は、key がローカルシェルの転送かを返す。
func (r *runTargetForwardRelays) isShellForward(key runTargetForwardKey) bool {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	return r.relays[key].shellTo != ""
}

// shellForwardsOf は、runTarget の sessionID のローカルシェルの転送を、一覧に載せる形で返す。ID の番号の順に並べる。
func (r *runTargetForwardRelays) shellForwardsOf(runTarget, sessionID string) []api.TerminalForward {
	r.mutex.Lock()
	defer r.mutex.Unlock()
	var forwards []api.TerminalForward
	for key, relay := range r.relays {
		if key.runTarget != runTarget || key.sessionID != sessionID || relay.shellTo == "" {
			continue
		}
		forwards = append(forwards, api.TerminalForward{
			Id: key.forwardID, Kind: "local", Listen: relay.listener.Addr().String(), To: relay.shellTo, Temporary: true,
		})
	}
	// map を回した順は毎回変わるので、開いた順（ID の番号の順）に並べる。
	slices.SortFunc(forwards, func(left, right api.TerminalForward) int {
		return cmp.Compare(shellForwardNumber(left.Id), shellForwardNumber(right.Id))
	})
	return forwards
}

func shellForwardNumber(id string) int {
	number, _ := strconv.Atoi(id[len(shellForwardIDPrefix):])
	return number
}
