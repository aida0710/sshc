package httpserver

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/remoteengine"
	"sshc/internal/session"
	"sshc/internal/terminal"
)

// runTargetShell は、実行先のローカルシェル1つと、それを取り次ぐこのマシンのエンジンと、実行先の 127.0.0.1 で
// 動く開発サーバーの役（受け取った行をそのまま返す）である。
type runTargetShell struct {
	local       *echo.Echo
	credentials session.Credentials
	sessionID   string
	directory   *listRefusingRelay
	devPort     int
}

// listRefusingRelay は、refuseLists のあいだ、実行先がセッションの一覧を断る（応答しない、ロックされた）ふりをする。
type listRefusingRelay struct {
	*relayWithLoopback
	refuseLists atomic.Bool
}

func (r *listRefusingRelay) CallAPI(ctx context.Context, runTarget string, call remoteengine.APICall) (remoteengine.APIAnswer, error) {
	if r.refuseLists.Load() && call.Method == http.MethodGet && call.Path == "/api/v1/terminal/sessions" {
		return remoteengine.APIAnswer{Status: http.StatusServiceUnavailable, ContentType: "application/problem+json", Body: []byte(`{"code":"vault_locked"}`)}, nil
	}
	return r.relayWithLoopback.CallAPI(ctx, runTarget, call)
}

func runTargetShellFixture(t *testing.T) runTargetShell {
	t.Helper()
	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x3c}, 8192)))
	if err != nil {
		t.Fatal(err)
	}
	remoteCredentials, _, err := manager.BootstrapForSession(bootstrap, "")
	if err != nil {
		t.Fatal(err)
	}
	registry := &terminal.Registry{Limits: func() terminal.Limits { return terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12} }}
	opened, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "sh",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return newScriptedPTY(), nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		registry.BeginShutdown()
		_ = registry.Wait()
	})
	remote := echo.New()
	remote.Use((Security{ExpectedHost: keyTestHost, ExpectedOrigin: "http://" + keyTestHost, Sessions: manager, WatchLock: neverLocked}).Middleware)
	registerTerminalRoutes(remote, TerminalHandlers{Registry: registry, Tickets: &terminal.Tickets{}, ExpectedOrigin: "http://" + keyTestHost})
	directory := &listRefusingRelay{relayWithLoopback: &relayWithLoopback{relayToEngine: relayToEngine{t: t, remote: remote, credentials: remoteCredentials}}}
	directory.engines = []string{"r100"}
	local, credentials := localEngineForRunTarget(t, directory)
	waitConnected(t, registry, opened.ID())
	return runTargetShell{local: local, credentials: credentials, sessionID: opened.ID(), directory: directory, devPort: echoServer(t)}
}

// echoServer は、受け取った行に echo: を付けて返す待ち受けを 127.0.0.1 に開き、そのポートを返す。
func echoServer(t *testing.T) int {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = listener.Close() })
	go func() {
		for {
			connection, err := listener.Accept()
			if err != nil {
				return
			}
			go func() {
				defer connection.Close()
				line, _ := bufio.NewReader(connection).ReadString('\n')
				_, _ = io.WriteString(connection, "echo:"+line)
			}()
		}
	}()
	return listener.Addr().(*net.TCPAddr).Port
}

func (fixture runTargetShell) startForward(t *testing.T, destination string) (int, []byte) {
	t.Helper()
	request := api.StartTerminalForwardRequest{Kind: "local", ListenPort: 0, Destination: stringPointer(destination)}
	started := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodPost,
		"/api/v1/engines/id-of-r100/terminal/sessions/"+fixture.sessionID+"/forwards", mustMarshal(t, request), "")
	return started.Code, started.Body.Bytes()
}

func (fixture runTargetShell) startCheckedForward(t *testing.T, destination string) (int, []byte) {
	t.Helper()
	request := api.StartTerminalForwardRequest{Kind: "local", ListenPort: 0, Destination: stringPointer(destination)}
	started := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodPost,
		"/api/v1/engines/id-of-r100/terminal/sessions/"+fixture.sessionID+"/forwards?checkDestination=true", mustMarshal(t, request), "")
	return started.Code, started.Body.Bytes()
}

func shellForwards(t *testing.T, body []byte) []api.TerminalForward {
	t.Helper()
	var listed api.TerminalSessionList
	if err := json.Unmarshal(body, &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Sessions) != 1 || listed.Sessions[0].Forwards == nil {
		return nil
	}
	return *listed.Sessions[0].Forwards
}

func TestALocalhostForwardOfARunTargetShellListensHereAndReachesTheRunTargetsLoopback(t *testing.T) {
	fixture := runTargetShellFixture(t)
	status, body := fixture.startForward(t, "localhost:"+strconv.Itoa(fixture.devPort))
	if status != http.StatusCreated {
		t.Fatalf("start = %d: %s", status, body)
	}
	forwards := shellForwards(t, body)
	if len(forwards) != 1 || forwards[0].Kind != "local" || forwards[0].To != "localhost:"+strconv.Itoa(fixture.devPort) {
		t.Fatalf("forwards = %+v, want the forward to the shell's localhost", forwards)
	}
	listen := forwards[0].Listen

	connection, err := net.DialTimeout("tcp", listen, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	_ = connection.SetDeadline(time.Now().Add(5 * time.Second))
	_, _ = io.WriteString(connection, "hello\n")
	reply, err := bufio.NewReader(connection).ReadString('\n')
	_ = connection.Close()
	if err != nil || reply != "echo:hello\n" {
		t.Fatalf("relayed reply = %q, %v", reply, err)
	}

	listedAgain := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodGet, "/api/v1/engines/id-of-r100/terminal/sessions", nil, "")
	if again := shellForwards(t, listedAgain.Body.Bytes()); len(again) != 1 || again[0].Listen != listen {
		t.Fatalf("the session list does not show the shell's forward: %s", listedAgain.Body.String())
	}

	stopped := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodDelete,
		"/api/v1/engines/id-of-r100/terminal/sessions/"+fixture.sessionID+"/forwards/"+forwards[0].Id, nil, "")
	if stopped.Code != http.StatusOK || len(shellForwards(t, stopped.Body.Bytes())) != 0 {
		t.Fatalf("stop = %d: %s", stopped.Code, stopped.Body.String())
	}
	if _, err := net.DialTimeout("tcp", listen, time.Second); err == nil {
		t.Fatal("this machine still listens after the forward stopped")
	}
	for _, call := range fixture.directory.relayed {
		if call.Method == http.MethodPost || call.Method == http.MethodDelete {
			t.Fatalf("the run target was asked %s %s, but its shell has no forwards of its own", call.Method, call.Path)
		}
	}
}

// 実行先のローカルシェルの localhost のリンクも、確かめて開くよう求められたら、実行先の 127.0.0.1 のそのポートへ
// 1度つないでみる。誰も待ち受けていなければ、待ち受けを開かずに理由を付けて断る。
func TestACheckedForwardOfARunTargetShellToAPortNobodyListensOnIsRefused(t *testing.T) {
	fixture := runTargetShellFixture(t)
	closed, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closedPort := closed.Addr().(*net.TCPAddr).Port
	_ = closed.Close()

	status, body := fixture.startCheckedForward(t, "localhost:"+strconv.Itoa(closedPort))
	var refused problemPayload
	if err := json.Unmarshal(body, &refused); err != nil {
		t.Fatalf("checked start = %d: %s: %v", status, body, err)
	}
	if status != http.StatusConflict || refused.Code != "terminal_forward_unreachable" || refused.Reason != terminal.ForwardProblemDestinationRefused {
		t.Fatalf("checked start = %d: %s", status, body)
	}

	// 断った転送は一覧に残さないので、次に開いた転送だけが並ぶ。
	status, body = fixture.startCheckedForward(t, "localhost:"+strconv.Itoa(fixture.devPort))
	if forwards := shellForwards(t, body); status != http.StatusCreated || len(forwards) != 1 || forwards[0].To != "localhost:"+strconv.Itoa(fixture.devPort) {
		t.Fatalf("checked start to the listening port = %d: %s", status, body)
	}
}

func TestAForwardOfARunTargetShellToAnotherHostIsRefused(t *testing.T) {
	fixture := runTargetShellFixture(t)
	for _, destination := range []string{"mirage.test:80", "10.0.0.5:5432", "localhost:0"} {
		if status, body := fixture.startForward(t, destination); status != http.StatusBadRequest {
			t.Fatalf("%s: start = %d: %s, want a refusal", destination, status, body)
		}
	}
}

func TestStoppingAShellForwardWhileTheRunTargetRefusesItsListKeepsTheOtherForwardsListening(t *testing.T) {
	fixture := runTargetShellFixture(t)
	destination := "127.0.0.1:" + strconv.Itoa(fixture.devPort)
	if status, body := fixture.startForward(t, destination); status != http.StatusCreated {
		t.Fatalf("first start = %d: %s", status, body)
	}
	status, body := fixture.startForward(t, destination)
	if status != http.StatusCreated {
		t.Fatalf("second start = %d: %s", status, body)
	}
	forwards := shellForwards(t, body)
	if len(forwards) != 2 {
		t.Fatalf("forwards = %+v, want both", forwards)
	}

	fixture.directory.refuseLists.Store(true)
	stopped := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodDelete,
		"/api/v1/engines/id-of-r100/terminal/sessions/"+fixture.sessionID+"/forwards/"+forwards[0].Id, nil, "")
	if stopped.Code != http.StatusServiceUnavailable {
		t.Fatalf("stop = %d: %s, want the run target's refusal passed on", stopped.Code, stopped.Body.String())
	}
	connection, err := net.DialTimeout("tcp", forwards[1].Listen, 5*time.Second)
	if err != nil {
		t.Fatalf("the other forward stopped listening: %v", err)
	}
	_ = connection.Close()
}
