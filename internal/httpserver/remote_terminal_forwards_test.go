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
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/labstack/echo/v5"
	"golang.org/x/crypto/ssh"

	"os"
	"path/filepath"
	"sshc/internal/api"
	"sshc/internal/remoteengine"
	"sshc/internal/session"
	"sshc/internal/storage"
	"sshc/internal/terminal"
	"sshc/internal/terminalrestore"
	"sshc/internal/testwait"
	"sync/atomic"
)

// relayToEngine は、実行先の役のエンジンへ、このマシンのエンジンが受け取った認証情報で要求を送る
// 偽物の RemoteEngineDirectory である。remoteengine.Manager が SSH の上で行うことを、同じ
// プロセスの中で行う。
type relayToEngine struct {
	fakeEngineDirectory
	t           *testing.T
	remote      *echo.Echo
	credentials session.Credentials
	// relayed は、実行先の役のエンジンへ送った要求である。
	relayed []remoteengine.APICall
}

func (r *relayToEngine) CallAPI(_ context.Context, _ string, call remoteengine.APICall) (remoteengine.APIAnswer, error) {
	r.relayed = append(r.relayed, call)
	recorder := sendKeyRequest(r.t, r.remote, r.credentials, call.Method, call.Path, call.Body, call.ActionToken)
	body, _ := io.ReadAll(recorder.Result().Body)
	return remoteengine.APIAnswer{Status: recorder.Code, ContentType: recorder.Header().Get(echo.HeaderContentType), Body: body}, nil
}

// ForwardFileAPI は、本文を流して運ぶ取り次ぎ（ファイルの中身、画像）を、同じプロセスの中で行う。
func (r *relayToEngine) ForwardFileAPI(w http.ResponseWriter, request *http.Request, _ string, remotePath string) error {
	body, err := io.ReadAll(request.Body)
	if err != nil {
		return err
	}
	recorder := sendKeyRequest(r.t, r.remote, r.credentials, request.Method, remotePath, body, "")
	w.Header().Set(echo.HeaderContentType, recorder.Header().Get(echo.HeaderContentType))
	w.WriteHeader(recorder.Code)
	_, err = w.Write(recorder.Body.Bytes())
	return err
}

// localEngineForRunTarget は、このマシンのエンジン（実行先の受け口）を立てる。
func localEngineForRunTarget(t *testing.T, directory RemoteEngineDirectory) (*echo.Echo, session.Credentials) {
	t.Helper()
	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x5a}, 8192)))
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := manager.BootstrapForSession(bootstrap, "")
	if err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	engine.Use((Security{
		ExpectedHost: keyTestHost, ExpectedOrigin: "http://" + keyTestHost, Sessions: manager, WatchLock: neverLocked,
	}).Middleware)
	registerRemoteEngineRoutes(engine, RemoteEngineHandlers{Engines: directory, ExpectedOrigin: "http://" + keyTestHost})
	return engine, credentials
}

// echoForwardProcess は、実行先のセッションの役である。転送を求められると、実行先の 127.0.0.1 の
// 空いたポートで、受け取った行をそのまま返す待ち受けを開く（宛先へつなぐ代わり）。
type echoForwardProcess struct {
	*scriptedPTY
	mutex     sync.Mutex
	listeners map[string]net.Listener
	forwards  []terminal.Forward
	asked     []string
	// foreground は、前面のプログラムとして答えるプロセスの番号である。0 のあいだは、シェルが前面にいると答える。
	foreground atomic.Int64
}

func (p *echoForwardProcess) ForegroundProgram() (terminal.ForegroundProgram, bool) {
	group := int(p.foreground.Load())
	return terminal.ForegroundProgram{Group: group, Name: "claude"}, group != 0
}

func (p *echoForwardProcess) ForegroundProcesses() ([]terminal.ForegroundProcess, bool) {
	group := int(p.foreground.Load())
	return []terminal.ForegroundProcess{{ID: group}}, group != 0
}

func (p *echoForwardProcess) Forwards() []terminal.Forward {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	return append([]terminal.Forward(nil), p.forwards...)
}

func (p *echoForwardProcess) StartForward(_ context.Context, request terminal.ForwardRequest) (terminal.Forward, error) {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	asked := request.Kind + " " + request.ListenPort + " " + request.Destination
	if request.CheckDestination {
		asked += " checked"
	}
	p.asked = append(p.asked, asked)
	listener, err := net.Listen("tcp", "127.0.0.1:"+request.ListenPort)
	if err != nil {
		return terminal.Forward{}, err
	}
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
	forward := terminal.Forward{ID: "pf-1", Kind: request.Kind, Listen: listener.Addr().String(), To: request.Destination, Temporary: true}
	p.listeners[forward.ID] = listener
	p.forwards = append(p.forwards, forward)
	return forward, nil
}

// endConnection は、接続が終わったセッションの役である。sshclient と同じく、転送の待ち受けは閉じても一覧には残し、
// シェルを終える。
func (p *echoForwardProcess) endConnection() {
	p.mutex.Lock()
	for _, listener := range p.listeners {
		_ = listener.Close()
	}
	p.mutex.Unlock()
	p.exit(terminal.ExitInfo{Code: 0, At: time.Now()})
}

func (p *echoForwardProcess) RetryForward(id string) (terminal.Forward, error) {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	for index := range p.forwards {
		if p.forwards[index].ID == id {
			p.forwards[index].Problem = ""
			return p.forwards[index], nil
		}
	}
	return terminal.Forward{}, terminal.ErrForwardNotFound
}

func (p *echoForwardProcess) StopForward(id string) error {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	if listener := p.listeners[id]; listener != nil {
		_ = listener.Close()
		delete(p.listeners, id)
	}
	for index, forward := range p.forwards {
		if forward.ID == id {
			p.forwards = append(p.forwards[:index], p.forwards[index+1:]...)
		}
	}
	return nil
}

// relayWithLoopback は、実行先の役のエンジンへ要求を送り、実行先の 127.0.0.1 へのつなぎを、同じ
// マシンの 127.0.0.1 へのつなぎで代わりにする。
type relayWithLoopback struct {
	relayToEngine
	// dialled は、最後につないだ実行先の接続名である。
	dialled atomic.Value
}

func (r *relayWithLoopback) DialRunTargetLoopback(ctx context.Context, alias string, port int) (net.Conn, error) {
	r.dialled.Store(alias)
	var dialer net.Dialer
	connection, err := dialer.DialContext(ctx, "tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(port)))
	if err != nil {
		// 実行先の 127.0.0.1 へは SSH の接続でつなぐ。つなげないポートは、sshd が connect failed で断る。
		return nil, &ssh.OpenChannelError{Reason: ssh.ConnectionFailed, Message: err.Error()}
	}
	return connection, nil
}

// runTargetForward は、実行先のセッション1つと、それを取り次ぐこのマシンのエンジンである。
type runTargetForward struct {
	local       *echo.Echo
	credentials session.Credentials
	sessionID   string
	process     *echoForwardProcess
	directory   *relayWithLoopback
	registry    *terminal.Registry
}

func runTargetForwardFixture(t *testing.T) runTargetForward {
	t.Helper()
	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x6b}, 8192)))
	if err != nil {
		t.Fatal(err)
	}
	remoteCredentials, _, err := manager.BootstrapForSession(bootstrap, "")
	if err != nil {
		t.Fatal(err)
	}
	process := &echoForwardProcess{scriptedPTY: newScriptedPTY(), listeners: map[string]net.Listener{}}
	registry := &terminal.Registry{Limits: func() terminal.Limits { return terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12} }}
	opened, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "web", Title: "web",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		registry.BeginShutdown()
		_ = registry.Wait()
		for id := range process.listeners {
			_ = process.StopForward(id)
		}
	})
	remote := echo.New()
	remote.Use((Security{ExpectedHost: keyTestHost, ExpectedOrigin: "http://" + keyTestHost, Sessions: manager, WatchLock: neverLocked}).Middleware)
	storageRoot, err := storage.NewWorkspace(storage.OSFileSystem{}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	previous, err := terminalrestore.NewService(storageRoot)
	if err != nil {
		t.Fatal(err)
	}
	if err := previous.Save([]terminalrestore.Session{{Kind: "ssh", Alias: "web", Workspace: "default", PinnedTitle: "build"}}); err != nil {
		t.Fatal(err)
	}
	restore, err := terminalrestore.NewService(storageRoot)
	if err != nil {
		t.Fatal(err)
	}
	registerTerminalRoutes(remote, TerminalHandlers{Registry: registry, RestoreOffers: restore, Tickets: &terminal.Tickets{}, ExpectedOrigin: "http://" + keyTestHost})
	directory := &relayWithLoopback{relayToEngine: relayToEngine{t: t, remote: remote, credentials: remoteCredentials}}
	directory.engines = []string{"r100"}
	local, credentials := localEngineForRunTarget(t, directory)
	waitConnected(t, registry, opened.ID())
	return runTargetForward{local: local, credentials: credentials, sessionID: opened.ID(), process: process, directory: directory, registry: registry}
}

// runTargetConnectLimit は、リモートセッションのターミナルが偽の接続先とつながるまで待つ上限である。
// つながればすぐ返るので、混んだ CI でも足りる長さを取る。
const runTargetConnectLimit = 5 * time.Second

func waitConnected(t *testing.T, registry *terminal.Registry, id string) {
	t.Helper()
	if !testwait.ReachedWithin(runTargetConnectLimit, func() bool {
		for _, view := range registry.Sessions() {
			if view.ID == id && view.State == terminal.StateConnected {
				return true
			}
		}
		return false
	}) {
		t.Fatal("the run target's session did not connect")
	}
}

// startRunTargetLocalForward は、実行先のセッションに local の転送を開き、このマシンの待ち受けのアドレスを返す。
func startRunTargetLocalForward(t *testing.T, local *echo.Echo, credentials session.Credentials, sessionID string) string {
	t.Helper()
	free, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := free.Addr().(*net.TCPAddr).Port
	_ = free.Close()
	request := api.StartTerminalForwardRequest{Kind: "local", ListenPort: port, Destination: stringPointer("10.0.0.5:5432")}
	started := sendKeyRequest(t, local, credentials, http.MethodPost, "/api/v1/engines/r100/terminal/sessions/"+sessionID+"/forwards", mustMarshal(t, request), "")
	if started.Code != http.StatusCreated {
		t.Fatalf("start = %d: %s", started.Code, started.Body.String())
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal(started.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	want := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	if forwards := *listed.Sessions[0].Forwards; len(forwards) != 1 || forwards[0].Listen != want {
		t.Fatalf("forwards = %+v, want the listener on this machine %s", forwards, want)
	}
	return want
}

// askForward は、転送の待ち受け listen へ1行送り、転送先の答えを返す。
func askForward(t *testing.T, listen string) string {
	t.Helper()
	connection, err := net.DialTimeout("tcp", listen, 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	defer connection.Close()
	_ = connection.SetDeadline(time.Now().Add(5 * time.Second))
	_, _ = io.WriteString(connection, "hello\n")
	reply, err := bufio.NewReader(connection).ReadString('\n')
	if err != nil {
		t.Fatalf("the forward answered %q, %v", reply, err)
	}
	return reply
}

func TestARunTargetForwardListensHereAndReachesThePortTheRunTargetOpened(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	local, credentials, sessionID, process := fixture.local, fixture.credentials, fixture.sessionID, fixture.process
	want := startRunTargetLocalForward(t, local, credentials, sessionID)
	if got := process.asked; len(got) != 1 || got[0] != "local 0 10.0.0.5:5432" {
		t.Fatalf("the run target was asked %q, want a forward on any free port to the same destination", got)
	}

	if reply := askForward(t, want); reply != "echo:hello\n" {
		t.Fatalf("relayed reply = %q", reply)
	}

	listedAgain := sendKeyRequest(t, local, credentials, http.MethodGet, "/api/v1/engines/r100/terminal/sessions", nil, "")
	if !strings.Contains(listedAgain.Body.String(), want) {
		t.Fatalf("the session list shows the run target's port instead of this machine's: %d %s", listedAgain.Code, listedAgain.Body.String())
	}

	stopped := sendKeyRequest(t, local, credentials, http.MethodDelete, "/api/v1/engines/r100/terminal/sessions/"+sessionID+"/forwards/pf-1", nil, "")
	if stopped.Code != http.StatusOK {
		t.Fatalf("stop = %d: %s", stopped.Code, stopped.Body.String())
	}
	if _, err := net.DialTimeout("tcp", want, time.Second); err == nil {
		t.Fatal("this machine still listens after the forward stopped")
	}
}

// 接続名を変えたあとの接続を前の接続名でつなぐと、その名前を別の接続先が使い始めたときに、そちらへつながる。
func TestAForwardKeepsListeningAndReachesTheRunTargetUnderItsNewNameAfterARename(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	listen := startRunTargetLocalForward(t, fixture.local, fixture.credentials, fixture.sessionID)

	fixture.directory.rename("r100", "mirage")

	if reply := askForward(t, listen); reply != "echo:hello\n" {
		t.Errorf("relayed reply after the rename = %q", reply)
	}
	if alias := fixture.directory.dialled.Load(); alias != "mirage" {
		t.Errorf("the forward connected to %v, want mirage", alias)
	}
	listed := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodGet, "/api/v1/engines/mirage/terminal/sessions", nil, "")
	if !strings.Contains(listed.Body.String(), listen) {
		t.Errorf("the session list no longer shows this machine's listener: %s", listed.Body.String())
	}
	stopped := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodDelete, "/api/v1/engines/mirage/terminal/sessions/"+fixture.sessionID+"/forwards/pf-1", nil, "")
	if stopped.Code != http.StatusOK {
		t.Errorf("stop after the rename = %d: %s", stopped.Code, stopped.Body.String())
	}
	if connection, err := net.DialTimeout("tcp", listen, time.Second); err == nil {
		_ = connection.Close()
		t.Error("this machine still listens after the forward stopped")
	}
}

func TestARunTargetForwardAskedForPortZeroListensOnAFreePortHereAndReportsIt(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	request := api.StartTerminalForwardRequest{Kind: "local", ListenPort: 0, Destination: stringPointer("localhost:5173")}
	started := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodPost,
		"/api/v1/engines/r100/terminal/sessions/"+fixture.sessionID+"/forwards", mustMarshal(t, request), "")
	if started.Code != http.StatusCreated {
		t.Fatalf("start = %d: %s", started.Code, started.Body.String())
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal(started.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	forwards := *listed.Sessions[0].Forwards
	if len(forwards) != 1 {
		t.Fatalf("forwards = %+v, want the one just opened", forwards)
	}
	host, port, err := net.SplitHostPort(forwards[0].Listen)
	if err != nil || host != "127.0.0.1" || port == "0" {
		t.Fatalf("listen = %q, want a port this machine chose on 127.0.0.1", forwards[0].Listen)
	}

	connection, err := net.DialTimeout("tcp", forwards[0].Listen, 5*time.Second)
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
}

// localhost のリンクを転送して開くときの、転送先を確かめる求めは、転送を開く実行先のエンジンへ渡す。
func TestARunTargetForwardAskedToCheckItsDestinationAsksTheRunTargetToCheck(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	request := api.StartTerminalForwardRequest{Kind: "local", ListenPort: 0, Destination: stringPointer("localhost:5173")}
	started := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodPost,
		"/api/v1/engines/r100/terminal/sessions/"+fixture.sessionID+"/forwards?checkDestination=true", mustMarshal(t, request), "")
	if started.Code != http.StatusCreated {
		t.Fatalf("start = %d: %s", started.Code, started.Body.String())
	}
	if got := fixture.process.asked; len(got) != 1 || got[0] != "local 0 localhost:5173 checked" {
		t.Fatalf("the run target was asked %q, want a checked forward", got)
	}
}

func TestARunTargetRemoteForwardOpensOnTheRunTargetAsAsked(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	local, credentials, sessionID, process := fixture.local, fixture.credentials, fixture.sessionID, fixture.process
	free, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := free.Addr().(*net.TCPAddr).Port
	_ = free.Close()
	request := api.StartTerminalForwardRequest{Kind: "remote", ListenPort: port, Destination: stringPointer("127.0.0.1:3000")}
	started := sendKeyRequest(t, local, credentials, http.MethodPost, "/api/v1/engines/r100/terminal/sessions/"+sessionID+"/forwards", mustMarshal(t, request), "")
	if started.Code != http.StatusCreated {
		t.Fatalf("start = %d: %s", started.Code, started.Body.String())
	}
	want := "remote " + strconv.Itoa(port) + " 127.0.0.1:3000"
	if got := process.asked; len(got) != 1 || got[0] != want {
		t.Fatalf("the run target was asked %q, want %q: the same port and destination", got, want)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal(started.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	reported := net.JoinHostPort("127.0.0.1", strconv.Itoa(port))
	if forwards := *listed.Sessions[0].Forwards; len(forwards) != 1 || forwards[0].Listen != reported || forwards[0].To != "127.0.0.1:3000" {
		t.Fatalf("forwards = %+v, want the listener the run target reported (%s)", forwards, reported)
	}

	stopped := sendKeyRequest(t, local, credentials, http.MethodDelete, "/api/v1/engines/r100/terminal/sessions/"+sessionID+"/forwards/pf-1", nil, "")
	if stopped.Code != http.StatusOK || len(process.Forwards()) != 0 {
		t.Fatalf("stop = %d: %s, run target forwards %+v", stopped.Code, stopped.Body.String(), process.Forwards())
	}
}

// 保存した転送は実行先の設定のもので、実行先が待ち受ける。開き直すのも実行先である。このマシンが待ち受ける、
// ほかの転送の中継はそのまま残る。
func TestAFailedSavedForwardOfARunTargetSessionIsStartedAgainOnTheRunTarget(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	relayedListen := startRunTargetLocalForward(t, fixture.local, fixture.credentials, fixture.sessionID)
	saved := terminal.Forward{ID: "pf-saved", Kind: terminal.ForwardLocal, Listen: "127.0.0.1:18080", To: "db.internal:5432", Problem: terminal.ForwardProblemAddressInUse}
	fixture.process.mutex.Lock()
	fixture.process.forwards = append(fixture.process.forwards, saved)
	fixture.process.mutex.Unlock()

	retried := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodPost,
		"/api/v1/engines/r100/terminal/sessions/"+fixture.sessionID+"/forwards/"+saved.ID+"/retry", nil, "")
	if retried.Code != http.StatusOK {
		t.Fatalf("retry = %d: %s", retried.Code, retried.Body.String())
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal(retried.Body.Bytes(), &listed); err != nil {
		t.Fatal(err)
	}
	forwards := *listed.Sessions[0].Forwards
	if len(forwards) != 2 || forwards[0].Listen != relayedListen {
		t.Fatalf("forwards after the retry = %+v, want the relayed one still at %s", forwards, relayedListen)
	}
	if opened := forwards[1]; opened.Id != saved.ID || opened.Problem != "" || opened.Listen != saved.Listen {
		t.Fatalf("saved forward after the retry = %+v", opened)
	}
}

// 実行先のセッションが接続し直すと、転送の ID は pf-1 から数え直しになる。同じ ID で開き直した転送の中継は、前の
// 中継を置き換える。置き換えた待ち受けを閉じないと、止める操作でも実行先を外す操作でも閉じられなくなり、実行先が
// もう閉じたポートへつなぎ続ける。
func TestAForwardOpenedAgainUnderTheSameIDClosesTheEarlierListener(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	earlier := startRunTargetLocalForward(t, fixture.local, fixture.credentials, fixture.sessionID)
	// 実行先で転送が終わった。画面はまだ一覧を読んでいない。
	if err := fixture.process.StopForward("pf-1"); err != nil {
		t.Fatal(err)
	}
	startRunTargetLocalForward(t, fixture.local, fixture.credentials, fixture.sessionID)
	if _, err := net.DialTimeout("tcp", earlier, time.Second); err == nil {
		t.Fatalf("the earlier listener %s still accepts after a forward of the same ID replaced it", earlier)
	}
}

// 実行先が転送の待ち受けを閉じると、そのポートは実行先の別の OS ユーザーでも待ち受けられる。このマシンの待ち受けが
// 開いたままだと、ユーザーのアプリの接続（DB のパスワードなど）をその相手へ渡す。転送の一覧を読んで、実行先がもう
// 待ち受けていない転送の中継は閉じる。
func TestARunTargetForwardThatNoLongerListensClosesThisMachinesListener(t *testing.T) {
	for _, tc := range []struct {
		name string
		end  func(t *testing.T, fixture runTargetForward)
	}{
		{"the session reconnected and lists another forward under the same ID", func(t *testing.T, fixture runTargetForward) {
			if err := fixture.process.StopForward("pf-1"); err != nil {
				t.Fatal(err)
			}
			if _, err := fixture.process.StartForward(context.Background(), terminal.ForwardRequest{Kind: terminal.ForwardLocal, ListenPort: "0", Destination: "10.0.0.5:5432"}); err != nil {
				t.Fatal(err)
			}
		}},
		{"the session ended and still lists the forward", func(t *testing.T, fixture runTargetForward) {
			fixture.process.endConnection()
			testwait.Until(t, func() bool {
				for _, view := range fixture.registry.Sessions() {
					if view.ID == fixture.sessionID {
						return view.State == terminal.StateExited
					}
				}
				return false
			})
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			fixture := runTargetForwardFixture(t)
			listen := startRunTargetLocalForward(t, fixture.local, fixture.credentials, fixture.sessionID)
			tc.end(t, fixture)
			listed := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodGet, "/api/v1/engines/r100/terminal/sessions", nil, "")
			if listed.Code != http.StatusOK || strings.Contains(listed.Body.String(), listen) {
				t.Fatalf("list = %d %s, want the forward without this machine's listener %s", listed.Code, listed.Body.String(), listen)
			}
			if _, err := net.DialTimeout("tcp", listen, time.Second); err == nil {
				t.Fatalf("this machine's listener %s still accepts for a forward the run target no longer listens for", listen)
			}
		})
	}
}

func TestRemovingARunTargetClosesItsForwardListeners(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	local, credentials, sessionID := fixture.local, fixture.credentials, fixture.sessionID
	listen := startRunTargetLocalForward(t, local, credentials, sessionID)
	removed := sendKeyRequest(t, local, credentials, http.MethodDelete, "/api/v1/engines/r100", nil, "")
	if removed.Code != http.StatusOK {
		t.Fatalf("remove = %d: %s", removed.Code, removed.Body.String())
	}
	if _, err := net.DialTimeout("tcp", listen, time.Second); err == nil {
		t.Fatal("this machine still listens for a run target that was removed")
	}
}

func TestTheRestoreOfferOfARunTargetWithAForwardPassesThroughAndKeepsTheListener(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	local, credentials, sessionID := fixture.local, fixture.credentials, fixture.sessionID
	listen := startRunTargetLocalForward(t, local, credentials, sessionID)
	offer := sendKeyRequest(t, local, credentials, http.MethodGet, "/api/v1/engines/r100/terminal/restore", nil, "")
	if offer.Code != http.StatusOK || !strings.Contains(offer.Body.String(), `"pinnedTitle":"build"`) {
		t.Fatalf("restore offer = %d: %s, want the offer as the run target wrote it", offer.Code, offer.Body.String())
	}
	connection, err := net.DialTimeout("tcp", listen, time.Second)
	if err != nil {
		t.Fatalf("reading the restore offer closed the forward's listener: %v", err)
	}
	_ = connection.Close()
}

// 転送を中継している間も、クイックコマンドと一括送信の確認のトークンは実行先へ届く。トークンは実行先の
// エンジンが出して確かめるので、落とすと、転送を開いている間だけ実行先が action_token_required で断る。
func TestARunTargetRelayingAForwardStillReceivesTheConfirmationToken(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	startRunTargetLocalForward(t, fixture.local, fixture.credentials, fixture.sessionID)
	fixture.directory.relayed = nil
	command := []byte(`{"command":"uptime","targets":["` + fixture.sessionID + `"]}`)
	sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodPost, "/api/v1/engines/r100/terminal/commands", command, "token-the-run-target-issued")
	relayed := fixture.directory.relayed
	if len(relayed) != 1 {
		t.Fatalf("relayed %+v, want the one command", relayed)
	}
	if got := relayed[0]; got.Path != "/api/v1/terminal/commands" || got.ActionToken != "token-the-run-target-issued" ||
		got.ContentType != "application/json" || !bytes.Equal(got.Body, command) {
		t.Fatalf("the run target received %s %s (%s) with the token %q: %s", got.Method, got.Path, got.ContentType, got.ActionToken, got.Body)
	}
}

// 会話は数秒ごとに聞かれる。転送を中継している接続先への取り次ぎは、答えを溜めてから返し、読む大きさに上限が
// ある（remoteengine の maxCalledAnswer）。長い会話の答えがそこに収まり、画面が持っている revision が接続先へ
// 送られる。
func TestTheConversationOfARunTargetSessionPassesThroughWithItsRevision(t *testing.T) {
	// JSON が6バイトに書き直す文字ばかりの長い発言を並べる。
	var transcript strings.Builder
	for index := range 40 {
		line, err := json.Marshal(map[string]any{"type": "user", "uuid": "u" + strconv.Itoa(index), "message": map[string]any{"content": "記号 " + strings.Repeat("<", 60_000)}})
		if err != nil {
			t.Fatal(err)
		}
		transcript.Write(line)
		transcript.WriteByte('\n')
	}
	writeFakeClaudeCode(t, transcript.String())
	fixture := runTargetForwardFixture(t)
	fixture.process.foreground.Store(fakeClaudeCodeProcess)
	path := "/api/v1/engines/r100/terminal/sessions/" + fixture.sessionID + "/conversation"

	startRunTargetLocalForward(t, fixture.local, fixture.credentials, fixture.sessionID)
	first := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodGet, path, nil, "")
	var conversation api.TerminalConversation
	if err := json.Unmarshal(first.Body.Bytes(), &conversation); first.Code != http.StatusOK || err != nil {
		t.Fatalf("conversation = %d, %v: %.200s", first.Code, err, first.Body.String())
	}
	if len(conversation.Entries) == 0 || !conversation.Earlier || first.Body.Len() > maximumConversationAnswerBytes {
		t.Fatalf("entries = %d, earlier = %v, %d bytes; want the newest part within %d bytes", len(conversation.Entries), conversation.Earlier, first.Body.Len(), maximumConversationAnswerBytes)
	}
	sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodGet, path+"?revision="+conversation.Revision, nil, "")
	relayed := fixture.directory.relayed
	if asked := relayed[len(relayed)-1]; !strings.HasSuffix(asked.Path, "/conversation") || asked.RawQuery != "revision="+conversation.Revision {
		t.Fatalf("the run target was asked %s?%s, want the revision shown", asked.Path, asked.RawQuery)
	}
}

// チャットから送る画像は、スマホの写真のように、ふつうの要求の上限（2 MiB）より大きい。リモートセッションでは、
// 接続先のエンジンへ流して渡し、ファイルは接続先に書かれる。
func TestAnImageAttachedInARunTargetSessionIsWrittenOnTheRunTarget(t *testing.T) {
	home := writeFakeClaudeCode(t, `{"type":"user","uuid":"u1","message":{"content":"この画像を見て"}}`+"\n")
	// 画像の置き場所は、ユーザーのキャッシュのフォルダの下である。テストでは作りもののホームに向ける。
	t.Setenv("XDG_CACHE_HOME", filepath.Join(home, "cache"))
	fixture := runTargetForwardFixture(t)
	fixture.process.foreground.Store(fakeClaudeCodeProcess)

	picture := append([]byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"), bytes.Repeat([]byte{0}, 3<<20)...)
	answer := sendKeyRequest(t, fixture.local, fixture.credentials, http.MethodPost, "/api/v1/engines/r100/terminal/sessions/"+fixture.sessionID+"/conversation/images", picture, "")
	var attached api.TerminalConversationAttachedImage
	if err := json.Unmarshal(answer.Body.Bytes(), &attached); answer.Code != http.StatusCreated || err != nil {
		t.Fatalf("attached image = %d, %v: %.200s", answer.Code, err, answer.Body.String())
	}
	written, err := os.ReadFile(attached.Path)
	if err != nil || !bytes.Equal(written, picture) {
		t.Fatalf("the file at %q holds %d bytes (%v), want the %d bytes sent", attached.Path, len(written), err, len(picture))
	}
}

// fakeClaudeCodeProcess は、テストで前面の Claude Code として答えるプロセスの番号である。作りものの番号なので、
// テストを流すマシンでは、別のプロセスが同じ番号で動いていることがある。
const fakeClaudeCodeProcess = 4242

// writeFakeClaudeCode は、番号 fakeClaudeCodeProcess の Claude Code が transcript の会話をしているように、設定の
// フォルダを作り、作りもののホームを返す。エンジンは、その番号のプロセスの環境変数を読めればそこから、読めなければ
// 自分の環境変数から CLAUDE_CONFIG_DIR を決め、空なら ~/.claude を使う。同じ番号の別のプロセスの環境変数を
// 読んでも同じフォルダに行き着くように、設定のフォルダを作りもののホームの .claude にする。
func writeFakeClaudeCode(t *testing.T, transcript string) (home string) {
	t.Helper()
	const sessionID = "0f0e0d0c-1111-2222-3333-444455556666"
	home = t.TempDir()
	t.Setenv("HOME", home)
	configDirectory := filepath.Join(home, ".claude")
	t.Setenv("CLAUDE_CONFIG_DIR", configDirectory)
	for path, content := range map[string]string{
		filepath.Join("sessions", strconv.Itoa(fakeClaudeCodeProcess)+".json"): `{"pid":` + strconv.Itoa(fakeClaudeCodeProcess) + `,"sessionId":"` + sessionID + `"}`,
		filepath.Join("projects", "-work-pelican", sessionID+".jsonl"):         transcript,
	} {
		if err := os.MkdirAll(filepath.Dir(filepath.Join(configDirectory, path)), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(configDirectory, path), []byte(content), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return home
}

// 閉じて取り消せるあいだ、実行先はセッションの転送を待ち受けたままにする。このマシンの待ち受けも残し、取り消したら
// 同じポートでまた使えるようにする。
func TestAForwardOfARunTargetSessionClosedWithUndoKeepsThisMachinesListenerUntilItComesBack(t *testing.T) {
	fixture := runTargetForwardFixture(t)
	local, credentials, sessionID := fixture.local, fixture.credentials, fixture.sessionID
	listen := startRunTargetLocalForward(t, local, credentials, sessionID)

	closed := sendKeyRequest(t, local, credentials, http.MethodPost, "/api/v1/engines/r100/terminal/sessions/"+sessionID+"/close", nil, "")
	if closed.Code != http.StatusOK || !strings.Contains(closed.Body.String(), `"closed"`) {
		t.Fatalf("close = %d: %s", closed.Code, closed.Body.String())
	}
	connection, err := net.DialTimeout("tcp", listen, time.Second)
	if err != nil {
		t.Fatalf("this machine's listener %s closed while the session could still come back: %v", listen, err)
	}
	_ = connection.Close()

	back := sendKeyRequest(t, local, credentials, http.MethodPost, "/api/v1/engines/r100/terminal/sessions/"+sessionID+"/undo-close", nil, "")
	if back.Code != http.StatusOK || !strings.Contains(back.Body.String(), listen) {
		t.Fatalf("undo = %d %s, want the forward listed at this machine's listener %s", back.Code, back.Body.String(), listen)
	}
}
