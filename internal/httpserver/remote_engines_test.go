package httpserver

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/browserauth"
	"sshc/internal/remoteengine"
	"sshc/internal/session"
	"sshc/internal/storage"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// runTargetIDPrefix は、偽物の一覧が付ける実行先の ID の頭である。ID と接続名を別の値にして、受け口が2つを取り違えたら、
// 一覧に無いものとして断られるようにする。
const runTargetIDPrefix = "id-of-"

// fakeEngineDirectory は、実行先の一覧と、取り次ぎに渡された実行先の ID と接続先のパスを覚える。
type fakeEngineDirectory struct {
	fakeRemoteEngines
	// engines は、足してある接続先の接続名である。
	engines []string
	// screenPresets は、実行先の ID ごとに、画面が読むプリセットとして選んだものである。
	screenPresets map[string]string
	addErr        error
	forwarded     []string
	// mediaOnly は、音声か動画の答えだけを渡す形で取り次いだ操作である。
	mediaOnly []string
	// streamedFiles は、本文を流して取り次いだ操作である。
	streamedFiles []string
	// waitedLong は、長い上限で取り次いだ操作である。
	waitedLong []string
	streamed   []string
	statusSeen remoteengine.Status
	statusErr  error
	controlled []string
	startErr   error
	actionLog  remoteengine.ActionLogRead
	logErr     error
	logAsked   []string
	unlocked   []string
	connected  map[string]bool
}

func (f *fakeEngineDirectory) Engines() ([]remoteengine.Engine, error) {
	var engines []remoteengine.Engine
	for _, alias := range f.engines {
		id := runTargetIDPrefix + alias
		engines = append(engines, remoteengine.Engine{RunTarget: remoteengine.RunTarget{ID: id, Alias: alias}, ScreenPreset: f.screenPresets[id]})
	}
	return engines, nil
}

// refuseUnlisted は、runTarget が一覧の実行先の ID でなければ ErrNotAdded を返す。接続名も断る。
func (f *fakeEngineDirectory) refuseUnlisted(runTarget string) error {
	alias, isID := strings.CutPrefix(runTarget, runTargetIDPrefix)
	if !isID || !slices.Contains(f.engines, alias) {
		return remoteengine.ErrNotAdded
	}
	return nil
}
func (f *fakeEngineDirectory) Connected(runTarget string) bool { return f.connected[runTarget] }
func (f *fakeEngineDirectory) ChooseScreenPreset(runTarget, presetID string) error {
	if err := f.refuseUnlisted(runTarget); err != nil {
		return err
	}
	if f.screenPresets == nil {
		f.screenPresets = map[string]string{}
	}
	f.screenPresets[runTarget] = presetID
	return nil
}
func (f *fakeEngineDirectory) DialRunTargetLoopback(context.Context, string, int) (net.Conn, error) {
	return nil, remoteengine.ErrNotAdded
}
func (f *fakeEngineDirectory) CallAPI(context.Context, string, remoteengine.APICall) (remoteengine.APIAnswer, error) {
	return remoteengine.APIAnswer{}, remoteengine.ErrNotAdded
}
func (f *fakeEngineDirectory) AddEngine(_ context.Context, alias string) (remoteengine.RunTarget, error) {
	if f.addErr != nil {
		return remoteengine.RunTarget{}, f.addErr
	}
	f.engines = append(f.engines, alias)
	return remoteengine.RunTarget{ID: runTargetIDPrefix + alias, Alias: alias}, nil
}
func (f *fakeEngineDirectory) RemoveEngine(runTarget string) error {
	f.engines = slices.DeleteFunc(f.engines, func(alias string) bool { return runTargetIDPrefix+alias == runTarget })
	return nil
}
func (f *fakeEngineDirectory) EngineStatus(_ context.Context, runTarget string) (remoteengine.Status, error) {
	if err := f.refuseUnlisted(runTarget); err != nil {
		return remoteengine.Status{}, err
	}
	return f.statusSeen, f.statusErr
}
func (f *fakeEngineDirectory) StartAction(_ context.Context, runTarget string, action remoteengine.EngineAction) (uint64, error) {
	if action != remoteengine.ActionStop && action != remoteengine.ActionRestart && action != remoteengine.ActionUpdate {
		return 0, remoteengine.ErrUnknownAction
	}
	if err := errors.Join(f.refuseUnlisted(runTarget), f.startErr); err != nil {
		return 0, err
	}
	f.controlled = append(f.controlled, runTarget+" "+string(action))
	return uint64(len(f.controlled)), nil
}
func (f *fakeEngineDirectory) ActionLog(runTarget string, cursor uint64, limit int) (remoteengine.ActionLogRead, error) {
	f.logAsked = append(f.logAsked, fmt.Sprintf("%s %d %d", runTarget, cursor, limit))
	return f.actionLog, errors.Join(f.refuseUnlisted(runTarget), f.logErr)
}
func (f *fakeEngineDirectory) UnlockVault(_ context.Context, runTarget, passphrase string) error {
	if err := f.refuseUnlisted(runTarget); err != nil {
		return err
	}
	if passphrase != "correct horse battery" {
		return remoteengine.ErrWrongPassphrase
	}
	f.unlocked = append(f.unlocked, runTarget)
	return nil
}
func (f *fakeEngineDirectory) ForwardAPI(w http.ResponseWriter, _ *http.Request, runTarget, remotePath string) error {
	if err := f.refuseUnlisted(runTarget); err != nil {
		return err
	}
	f.forwarded = append(f.forwarded, runTarget+" "+remotePath)
	w.WriteHeader(http.StatusOK)
	return nil
}
func (f *fakeEngineDirectory) ForwardSlowAPI(w http.ResponseWriter, r *http.Request, runTarget, remotePath string) error {
	f.waitedLong = append(f.waitedLong, remotePath)
	return f.ForwardAPI(w, r, runTarget, remotePath)
}
func (f *fakeEngineDirectory) ForwardFileAPI(w http.ResponseWriter, r *http.Request, runTarget, remotePath string) error {
	f.streamedFiles = append(f.streamedFiles, remotePath)
	return f.ForwardAPI(w, r, runTarget, remotePath)
}
func (f *fakeEngineDirectory) ForwardMediaAPI(w http.ResponseWriter, r *http.Request, runTarget, remotePath string) error {
	f.mediaOnly = append(f.mediaOnly, remotePath)
	return f.ForwardAPI(w, r, runTarget, remotePath)
}
func (f *fakeEngineDirectory) ForwardTerminalStream(w http.ResponseWriter, _ *http.Request, runTarget string) error {
	if err := f.refuseUnlisted(runTarget); err != nil {
		return err
	}
	f.streamed = append(f.streamed, runTarget)
	w.WriteHeader(http.StatusSwitchingProtocols)
	return nil
}

func remoteEnginesEngine(directory *fakeEngineDirectory) *echo.Echo {
	engine := echo.New()
	registerRemoteEngineRoutes(engine, RemoteEngineHandlers{Engines: directory, ExpectedOrigin: "http://127.0.0.1:54447"})
	return engine
}

func TestAnAddedEngineIsListedAndAnIncompatibleEngineNamesTheRemoteVersion(t *testing.T) {
	directory := &fakeEngineDirectory{}
	engine := remoteEnginesEngine(directory)
	recorder := send(t, engine, http.MethodPost, "/api/v1/engines", `{"alias":"r100"}`, map[string]string{"Content-Type": "application/json"})
	if recorder.Code != http.StatusCreated {
		t.Fatalf("add = %d %s", recorder.Code, recorder.Body.String())
	}
	recorder = send(t, engine, http.MethodGet, "/api/v1/engines", "", nil)
	if list := decodeAs[api.RemoteEngineList](t, recorder.Body.String()); len(list.Engines) != 1 || list.Engines[0].Alias != "r100" || list.Engines[0].Id != "id-of-r100" {
		t.Fatalf("list = %s", recorder.Body.String())
	}

	if decodeAs[api.RemoteEngineList](t, recorder.Body.String()).Engines[0].Connected {
		t.Fatalf("an engine with no connection was listed as connected: %s", recorder.Body.String())
	}
	directory.connected = map[string]bool{"id-of-r100": true}
	recorder = send(t, engine, http.MethodGet, "/api/v1/engines", "", nil)
	if !decodeAs[api.RemoteEngineList](t, recorder.Body.String()).Engines[0].Connected {
		t.Fatalf("a connected engine was not listed as connected: %s", recorder.Body.String())
	}

	directory.statusErr = &remoteengine.IncompatibleEngineError{Local: "v0.53.0", Remote: "v0.51.0"}
	recorder = send(t, engine, http.MethodGet, "/api/v1/engines/id-of-r100/status", "", nil)
	problem := decodeAs[api.Problem](t, recorder.Body.String())
	if recorder.Code != http.StatusConflict || problem.Code != "remote_engine_incompatible" || problem.Detail == nil || *problem.Detail != "v0.51.0" {
		t.Fatalf("incompatible = %d %s", recorder.Code, recorder.Body.String())
	}
}

func TestAScreenPresetChosenForAnEngineIsListedWithItAndIsNotSentToTheEngine(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100", "mirage"}}
	engine := remoteEnginesEngine(directory)
	json := map[string]string{"Content-Type": "application/json"}

	recorder := send(t, engine, http.MethodPut, "/api/v1/engines/id-of-r100/screen-preset", `{"presetId":"phone"}`, json)
	list := decodeAs[api.RemoteEngineList](t, recorder.Body.String())
	if recorder.Code != http.StatusOK || list.Engines[0].ScreenPreset == nil || *list.Engines[0].ScreenPreset != "phone" || list.Engines[1].ScreenPreset != nil {
		t.Fatalf("choose = %d %s", recorder.Code, recorder.Body.String())
	}
	if len(directory.forwarded) != 0 {
		t.Fatalf("the choice was forwarded to the engine: %v", directory.forwarded)
	}

	recorder = send(t, engine, http.MethodPut, "/api/v1/engines/id-of-r100/screen-preset", `{"presetId":"not a preset id"}`, json)
	if problem := decodeAs[api.Problem](t, recorder.Body.String()); recorder.Code != http.StatusBadRequest || problem.Code != "invalid_request" {
		t.Fatalf("an invalid preset id = %d %s", recorder.Code, recorder.Body.String())
	}
	recorder = send(t, engine, http.MethodPut, "/api/v1/engines/id-of-pelican/screen-preset", `{"presetId":"phone"}`, json)
	if problem := decodeAs[api.Problem](t, recorder.Body.String()); recorder.Code != http.StatusNotFound || problem.Code != "remote_engine_not_added" {
		t.Fatalf("an engine that was not added = %d %s", recorder.Code, recorder.Body.String())
	}
}

func TestAnIncompatibleEngineIsRefusedWithBothCompatibilitiesSoTheOlderSideCanBeNamed(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	for name, tc := range map[string]struct{ named, want int }{
		"a newer remote":                {named: remoteengine.Compatibility + 1, want: remoteengine.Compatibility + 1},
		"a remote that names no number": {named: 0, want: 0},
		"a remote that names nonsense":  {named: -3, want: 0},
	} {
		directory.statusErr = &remoteengine.IncompatibleEngineError{Local: "v0.53.0", Remote: "v0.54.0", RemoteCompatibility: tc.named}
		recorder := send(t, engine, http.MethodGet, "/api/v1/engines/id-of-r100/status", "", nil)
		pair := decodeAs[api.Problem](t, recorder.Body.String()).RunTargetCompatibility
		if pair == nil || pair.ThisMachine != remoteengine.Compatibility || pair.Remote != tc.want {
			t.Errorf("%s: %s", name, recorder.Body.String())
		}
	}
}

func TestATerminalOperationIsForwardedToTheSamePathOnTheRemoteEngine(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	for _, tc := range []struct{ method, path, remote string }{
		{http.MethodGet, "/api/v1/engines/id-of-r100/terminal/sessions", "id-of-r100 /api/v1/terminal/sessions"},
		{http.MethodPut, "/api/v1/engines/id-of-r100/terminal/sessions/abc/workspace", "id-of-r100 /api/v1/terminal/sessions/abc/workspace"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/terminal/sessions/abc/reconnect/stop", "id-of-r100 /api/v1/terminal/sessions/abc/reconnect/stop"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/terminal/sessions/abc/host-key", "id-of-r100 /api/v1/terminal/sessions/abc/host-key"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/terminal/sessions/abc/password-save", "id-of-r100 /api/v1/terminal/sessions/abc/password-save"},
		{http.MethodPatch, "/api/v1/engines/id-of-r100/terminal/workspaces/w1", "id-of-r100 /api/v1/terminal/workspaces/w1"},
		{http.MethodPut, "/api/v1/engines/id-of-r100/terminal/workspaces/w1/position", "id-of-r100 /api/v1/terminal/workspaces/w1/position"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/terminal/restore", "id-of-r100 /api/v1/terminal/restore"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/terminal/restore", "id-of-r100 /api/v1/terminal/restore"},
		{http.MethodDelete, "/api/v1/engines/id-of-r100/terminal/restore", "id-of-r100 /api/v1/terminal/restore"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/terminal/machine", "id-of-r100 /api/v1/terminal/machine"},
		// クイックコマンドと一括送信は、実行先のエンジンがそのスニペットで展開する。
		{http.MethodPost, "/api/v1/engines/id-of-r100/terminal/commands/preview", "id-of-r100 /api/v1/terminal/commands/preview"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/terminal/commands", "id-of-r100 /api/v1/terminal/commands"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/config/overview", "id-of-r100 /api/v1/config/overview"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/connections/recent", "id-of-r100 /api/v1/connections/recent"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/actions", "id-of-r100 /api/v1/actions"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/config/host", "id-of-r100 /api/v1/config/host"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/config/unincluded-files", "id-of-r100 /api/v1/config/unincluded-files"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/passwords/web/eligibility", "id-of-r100 /api/v1/passwords/web/eligibility"},
		{http.MethodDelete, "/api/v1/engines/id-of-r100/credentials/password/assign/web", "id-of-r100 /api/v1/credentials/password/assign/web"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/keys/k1/reveal", "id-of-r100 /api/v1/keys/k1/reveal"},
		{http.MethodDelete, "/api/v1/engines/id-of-r100/vpn/profiles/office/route", "id-of-r100 /api/v1/vpn/profiles/office/route"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/diagnostics/reachability", "id-of-r100 /api/v1/diagnostics/reachability"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/config/save", "id-of-r100 /api/v1/config/save"},
		{http.MethodPatch, "/api/v1/engines/id-of-r100/connections", "id-of-r100 /api/v1/connections"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/history/pending/tx-1", "id-of-r100 /api/v1/history/pending/tx-1"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/known-hosts", "id-of-r100 /api/v1/known-hosts"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/known-hosts/delete", "id-of-r100 /api/v1/known-hosts/delete"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/known-hosts/scan", "id-of-r100 /api/v1/known-hosts/scan"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/known-hosts/add", "id-of-r100 /api/v1/known-hosts/add"},
		// 画面はまるごと実行先のものになる。設定、キー設定、スニペット、同期、更新、Vault のマスターパスワードも。
		{http.MethodGet, "/api/v1/engines/id-of-r100/settings", "id-of-r100 /api/v1/settings"},
		{http.MethodPut, "/api/v1/engines/id-of-r100/settings/presets/default", "id-of-r100 /api/v1/settings/presets/default"},
		{http.MethodPut, "/api/v1/engines/id-of-r100/settings/state", "id-of-r100 /api/v1/settings/state"},
		{http.MethodPut, "/api/v1/engines/id-of-r100/metadata/keybar", "id-of-r100 /api/v1/metadata/keybar"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/snippets", "id-of-r100 /api/v1/snippets"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/snippets/jobs", "id-of-r100 /api/v1/snippets/jobs"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/sync", "id-of-r100 /api/v1/sync"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/sync/push", "id-of-r100 /api/v1/sync/push"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/about", "id-of-r100 /api/v1/about"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/update", "id-of-r100 /api/v1/update"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/update/log", "id-of-r100 /api/v1/update/log"},
		{http.MethodPatch, "/api/v1/engines/id-of-r100/terminal/backgrounds/sky.png", "id-of-r100 /api/v1/terminal/backgrounds/sky.png"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/passwords/change", "id-of-r100 /api/v1/passwords/change"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/passwords/reset-unsupported", "id-of-r100 /api/v1/passwords/reset-unsupported"},
	} {
		directory.forwarded = nil
		recorder := send(t, engine, tc.method, tc.path, "", nil)
		if recorder.Code != http.StatusOK || len(directory.forwarded) != 1 || directory.forwarded[0] != tc.remote {
			t.Errorf("%s %s = %d, forwarded %v", tc.method, tc.path, recorder.Code, directory.forwarded)
		}
	}
	if recorder := send(t, engine, http.MethodGet, "/api/v1/engines/-oProxy/terminal/sessions", "", nil); recorder.Code != http.StatusBadRequest {
		t.Fatalf("unsafe alias = %d", recorder.Code)
	}
}

// 画面のログイン（session）と、リモートセッションの一覧（engines）は、リモートセッションを選んでいてもこのマシンの
// ものである。取り次ぐルートに入ると、画面の操作が実行先のマシンを変えてしまう。
func TestWhatStaysThisMachinesIsNeverForwarded(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	for _, tc := range []struct{ method, path string }{
		{http.MethodPost, "/api/v1/engines/id-of-r100/session/bootstrap"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/session/renew"},
		{http.MethodPost, "/api/v1/engines/id-of-r100/session/sign-out"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/engines"},
		{http.MethodGet, "/api/v1/engines/id-of-r100/health"},
	} {
		directory.forwarded = nil
		recorder := send(t, engine, tc.method, tc.path, "", nil)
		if len(directory.forwarded) != 0 || (recorder.Code != http.StatusNotFound && recorder.Code != http.StatusMethodNotAllowed) {
			t.Errorf("%s %s = %d, forwarded %v", tc.method, tc.path, recorder.Code, directory.forwarded)
		}
	}
}

// よそのマシンの答えを待つ操作は、実行先がまだ働いているうちに「届かない」と断らないよう、長く待つ。
func TestOperationsThatWaitForAnotherHostAreForwardedWithTheLongLimit(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	for _, tc := range []struct {
		method, path string
		long         bool
	}{
		{http.MethodPost, "/api/v1/engines/id-of-r100/diagnostics/authentication", true},
		{http.MethodPost, "/api/v1/engines/id-of-r100/known-hosts/scan", true},
		{http.MethodPost, "/api/v1/engines/id-of-r100/vpn/profiles/office/route", true},
		{http.MethodPost, "/api/v1/engines/id-of-r100/remote-keys/register", true},
		{http.MethodGet, "/api/v1/engines/id-of-r100/sftp/web/entries", true},
		{http.MethodGet, "/api/v1/engines/id-of-r100/config/overview", false},
		{http.MethodPost, "/api/v1/engines/id-of-r100/config/save", false},
		{http.MethodGet, "/api/v1/engines/id-of-r100/sftp/transfers", false},
		{http.MethodPost, "/api/v1/engines/id-of-r100/sync/push", true},
		{http.MethodPost, "/api/v1/engines/id-of-r100/update/check", true},
		{http.MethodGet, "/api/v1/engines/id-of-r100/settings", false},
	} {
		directory.forwarded, directory.waitedLong = nil, nil
		recorder := send(t, engine, tc.method, tc.path, "", nil)
		if recorder.Code != http.StatusOK || len(directory.forwarded) != 1 || (len(directory.waitedLong) == 1) != tc.long {
			t.Errorf("%s %s = %d, forwarded %v, with the long limit %v", tc.method, tc.path, recorder.Code, directory.forwarded, directory.waitedLong)
		}
	}
}

// ファイルの中身を運ぶ操作は、溜めると共通の上限（2 MiB）で切れるので、流して取り次ぐ。
func TestOperationsThatCarryAFileAreForwardedAsStreams(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	for _, tc := range []struct {
		method, path string
		streamed     bool
	}{
		{http.MethodGet, "/api/v1/engines/id-of-r100/sftp/web/download", true},
		{http.MethodGet, "/api/v1/engines/id-of-r100/sftp/web/archive", true},
		{http.MethodGet, "/api/v1/engines/id-of-r100/sftp/web/thumbnail", true},
		{http.MethodPatch, "/api/v1/engines/id-of-r100/sftp/web/uploads/u1", true},
		{http.MethodGet, "/api/v1/engines/id-of-r100/sftp/local/download", true},
		{http.MethodPost, "/api/v1/engines/id-of-r100/sftp/web/uploads/u1/complete", false},
		{http.MethodGet, "/api/v1/engines/id-of-r100/sftp/local/entries", false},
		{http.MethodPost, "/api/v1/engines/id-of-r100/terminal/backgrounds", true},
		{http.MethodGet, "/api/v1/engines/id-of-r100/terminal/backgrounds/sky.png", true},
		{http.MethodGet, "/api/v1/engines/id-of-r100/terminal/backgrounds", false},
	} {
		directory.forwarded, directory.streamedFiles = nil, nil
		recorder := send(t, engine, tc.method, tc.path, "", nil)
		if recorder.Code != http.StatusOK || len(directory.forwarded) != 1 || (len(directory.streamedFiles) == 1) != tc.streamed {
			t.Errorf("%s %s = %d, forwarded %v, as a stream %v", tc.method, tc.path, recorder.Code, directory.forwarded, directory.streamedFiles)
		}
	}
	// トークン無しで読めるのはメディアのルートだけで、音声か動画の答えだけを渡す取り次ぎを通る。
	directory.forwarded, directory.mediaOnly = nil, nil
	if recorder := send(t, engine, http.MethodGet, "/api/v1/engines/id-of-r100/sftp/media/ticket-1", "", nil); recorder.Code != http.StatusOK || len(directory.mediaOnly) != 1 {
		t.Errorf("the media route = %d, as media only %v", recorder.Code, directory.mediaOnly)
	}
}

// 実行先のファイルの中身を運ぶ答えは、文書として開かれても（リンクや［新しいタブで動画を開く］）、
// このマシンの画面のオリジンの外の、スクリプトの動かない文書になる。
func TestAForwardedFileOrMediaAnswerOpenedAsAPageIsSandboxed(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	for _, path := range []string{
		"/api/v1/engines/id-of-r100/sftp/media/ticket-1",
		"/api/v1/engines/id-of-r100/sftp/web/download",
		"/api/v1/engines/id-of-r100/sftp/local/preview",
	} {
		recorder := send(t, engine, http.MethodGet, path, "", nil)
		if policies := recorder.Header().Values("Content-Security-Policy"); recorder.Code != http.StatusOK || !slices.Contains(policies, "sandbox") {
			t.Errorf("GET %s = %d, Content-Security-Policy %q, want a sandbox", path, recorder.Code, policies)
		}
	}
}

func TestTheForwardedStreamRequiresThisMachinesOrigin(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	foreign := httptest.NewRequest(http.MethodGet, "/engines/id-of-r100/terminal/stream?ticket=t", nil)
	foreign.Header.Set("Origin", "http://attacker.example")
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, foreign)
	if recorder.Code != http.StatusForbidden || len(directory.streamed) != 0 {
		t.Fatalf("foreign origin = %d, streamed %v", recorder.Code, directory.streamed)
	}
	local := httptest.NewRequest(http.MethodGet, "/engines/id-of-r100/terminal/stream?ticket=t", nil)
	local.Header.Set("Origin", "http://127.0.0.1:54447")
	recorder = httptest.NewRecorder()
	engine.ServeHTTP(recorder, local)
	if len(directory.streamed) != 1 || directory.streamed[0] != "id-of-r100" {
		t.Fatalf("local origin streamed %v (status %d)", directory.streamed, recorder.Code)
	}
}

func TestEachReasonAnEngineCannotBeUsedHasItsOwnCode(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
		code   string
	}{
		{remoteengine.ErrNotAdded, http.StatusNotFound, "remote_engine_not_added"},
		{remoteengine.ErrNotRunning, http.StatusBadGateway, "remote_engine_not_running"},
		{remoteengine.ErrUnproven, http.StatusBadGateway, "remote_engine_unproven"},
	} {
		directory := &fakeEngineDirectory{addErr: tc.err}
		recorder := send(t, remoteEnginesEngine(directory), http.MethodPost, "/api/v1/engines", `{"alias":"r100"}`, map[string]string{"Content-Type": "application/json"})
		if recorder.Code != tc.status || decodeAs[api.Problem](t, recorder.Body.String()).Code != tc.code {
			t.Errorf("%v = %d %s, want %d %s", tc.err, recorder.Code, recorder.Body.String(), tc.status, tc.code)
		}
	}
}

func TestControlStartsTheChosenActionAndRefusesAnUnknownOneOrASecondOne(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	headers := map[string]string{"Content-Type": "application/json"}
	recorder := send(t, engine, http.MethodPost, "/api/v1/engines/id-of-r100/control", `{"action":"restart"}`, headers)
	if recorder.Code != http.StatusAccepted || decodeAs[api.RemoteEngineActionStarted](t, recorder.Body.String()).Generation != 1 {
		t.Fatalf("restart = %d %s", recorder.Code, recorder.Body.String())
	}
	if strings.Join(directory.controlled, ",") != "id-of-r100 restart" {
		t.Fatalf("controlled = %v", directory.controlled)
	}
	recorder = send(t, engine, http.MethodPost, "/api/v1/engines/id-of-r100/control", `{"action":"reboot"}`, headers)
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("unknown action = %d %s", recorder.Code, recorder.Body.String())
	}
	directory.startErr = remoteengine.ErrActionRunning
	recorder = send(t, engine, http.MethodPost, "/api/v1/engines/id-of-r100/control", `{"action":"update"}`, headers)
	if recorder.Code != http.StatusConflict || decodeAs[api.Problem](t, recorder.Body.String()).Code != "remote_engine_action_running" {
		t.Fatalf("while another runs = %d %s", recorder.Code, recorder.Body.String())
	}
}

func TestTheActionLogReturnsTheOutputFromTheCursorAndWhyItEnded(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}, actionLog: remoteengine.ActionLogRead{
		Generation: 2, Action: remoteengine.ActionUpdate, Done: true, Failure: remoteengine.ErrNotInstalled,
		Read:   terminal.RingRead{Start: 5, Next: 25, End: 25},
		Output: "sshc was not found\n",
	}}
	engine := remoteEnginesEngine(directory)
	recorder := send(t, engine, http.MethodGet, "/api/v1/engines/id-of-r100/control/log?cursor=5&limit=100", "", nil)
	log := decodeAs[api.RemoteEngineActionLog](t, recorder.Body.String())
	if recorder.Code != http.StatusOK || log.Generation != 2 || log.Action != api.RemoteEngineActionUpdate || !log.Done || log.Succeeded {
		t.Fatalf("log = %d %s", recorder.Code, recorder.Body.String())
	}
	if log.Problem == nil || *log.Problem != "remote_engine_not_installed" || log.Output != "sshc was not found\n" {
		t.Fatalf("log = %s", recorder.Body.String())
	}
	if log.Cursor != (api.TerminalControlCursor{Requested: 5, Start: 5, Next: 25, End: 25}) || strings.Join(directory.logAsked, ",") != "id-of-r100 5 100" {
		t.Fatalf("cursor = %+v, asked %v", log.Cursor, directory.logAsked)
	}

	directory.actionLog.Failure = nil
	recorder = send(t, engine, http.MethodGet, "/api/v1/engines/id-of-r100/control/log", "", nil)
	if strings.Contains(recorder.Body.String(), `"problem"`) {
		t.Fatalf("an action that ran to the end = %s", recorder.Body.String())
	}
	for _, tc := range []struct {
		query  string
		err    error
		status int
		code   string
	}{
		{"?cursor=x", nil, http.StatusBadRequest, "invalid_terminal_cursor"},
		{"?limit=99999999", nil, http.StatusBadRequest, "invalid_terminal_cursor"},
		{"", remoteengine.ErrNoAction, http.StatusNotFound, "remote_engine_no_action"},
		{"?cursor=99", remoteengine.ErrActionCursorAhead, http.StatusConflict, "terminal_cursor_ahead"},
		{"", remoteengine.ErrNotAdded, http.StatusNotFound, "remote_engine_not_added"},
	} {
		directory.logErr = tc.err
		recorder := send(t, engine, http.MethodGet, "/api/v1/engines/id-of-r100/control/log"+tc.query, "", nil)
		if recorder.Code != tc.status || decodeAs[api.Problem](t, recorder.Body.String()).Code != tc.code {
			t.Errorf("%q with %v = %d %s, want %d %s", tc.query, tc.err, recorder.Code, recorder.Body.String(), tc.status, tc.code)
		}
	}
}

func TestAnActionThatEndedForAnotherReasonThanItsExitCodeNamesThatReason(t *testing.T) {
	for failure, want := range map[error]string{
		remoteengine.ErrActionTimedOut: "remote_engine_action_timed_out",
		remoteengine.ErrClosed:         "server_stopping",
		errors.New("ssh: lost"):        "remote_engine_failed",
	} {
		if got := actionFailureCode(failure); got == nil || *got != want {
			t.Errorf("%v = %v, want %s", failure, got, want)
		}
	}
}

func TestTheRemoteVaultIsUnlockedAndAWrongPasswordIsNotMistakenForThisMachinesSession(t *testing.T) {
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := remoteEnginesEngine(directory)
	headers := map[string]string{"Content-Type": "application/json"}
	recorder := send(t, engine, http.MethodPost, "/api/v1/engines/id-of-r100/vault/unlock", `{"passphrase":"correct horse battery"}`, headers)
	if recorder.Code != http.StatusNoContent || strings.Join(directory.unlocked, ",") != "id-of-r100" {
		t.Fatalf("unlock = %d %s, unlocked %v", recorder.Code, recorder.Body.String(), directory.unlocked)
	}
	recorder = send(t, engine, http.MethodPost, "/api/v1/engines/id-of-r100/vault/unlock", `{"passphrase":"wrong"}`, headers)
	if recorder.Code != http.StatusForbidden || !strings.Contains(recorder.Body.String(), `"remote_engine_wrong_passphrase"`) {
		t.Fatalf("wrong password = %d %s", recorder.Code, recorder.Body.String())
	}
}

func TestTheForwardedStreamIsReachedOnlyWithThisMachinesSessionAndAnUnlockedVault(t *testing.T) {
	sessions, _, err := session.NewManager(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := sessions.JoinOrIssue("", "")
	if err != nil {
		t.Fatal(err)
	}
	var unlocked atomic.Bool
	directory := &fakeEngineDirectory{engines: []string{"r100"}}
	engine := echo.New()
	engine.Use((Security{
		ExpectedHost: "127.0.0.1:54447", ExpectedOrigin: "http://127.0.0.1:54447",
		Sessions: sessions, WatchLock: unlockedWhile(unlocked.Load),
	}).Middleware)
	registerRemoteEngineRoutes(engine, RemoteEngineHandlers{Engines: directory, ExpectedOrigin: "http://127.0.0.1:54447"})
	stream := func(cookie string) int {
		request := httptest.NewRequest(http.MethodGet, "/engines/id-of-r100/terminal/stream?ticket=x", nil)
		request.Host = "127.0.0.1:54447"
		request.Header.Set("Origin", "http://127.0.0.1:54447")
		if cookie != "" {
			request.AddCookie(&http.Cookie{Name: SessionCookie, Value: cookie})
		}
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, request)
		return recorder.Code
	}

	for _, tc := range []struct {
		name   string
		cookie string
		open   bool
		want   int
	}{
		{"no session", "", true, http.StatusUnauthorized},
		{"an unknown session", "not-a-session", true, http.StatusUnauthorized},
		{"a locked vault", credentials.SessionID, false, http.StatusConflict},
	} {
		unlocked.Store(tc.open)
		if code := stream(tc.cookie); code != tc.want || len(directory.streamed) != 0 {
			t.Fatalf("%s = %d, streamed %v, want %d and nothing streamed", tc.name, code, directory.streamed, tc.want)
		}
	}
	unlocked.Store(true)
	if code := stream(credentials.SessionID); len(directory.streamed) != 1 {
		t.Fatalf("this machine's session = %d, streamed %v", code, directory.streamed)
	}
}

// holdingEngineDirectory は、取り次いだ入出力を、要求の context が終わるまで開いたままにする接続先の役である。
type holdingEngineDirectory struct {
	*fakeEngineDirectory
	opened chan struct{}
	closed chan struct{}
}

func (d *holdingEngineDirectory) ForwardTerminalStream(_ http.ResponseWriter, r *http.Request, _ string) error {
	close(d.opened)
	<-r.Context().Done()
	close(d.closed)
	return nil
}

func TestLockingTheVaultCutsAForwardedStreamThatIsAlreadyOpen(t *testing.T) {
	sessions, _, err := session.NewManager(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := sessions.JoinOrIssue("", "")
	if err != nil {
		t.Fatal(err)
	}
	vault := newLockableVault()
	directory := &holdingEngineDirectory{
		fakeEngineDirectory: &fakeEngineDirectory{engines: []string{"r100"}},
		opened:              make(chan struct{}), closed: make(chan struct{}),
	}
	engine := echo.New()
	engine.Use((Security{
		ExpectedHost: "127.0.0.1:54447", ExpectedOrigin: "http://127.0.0.1:54447",
		Sessions: sessions, WatchLock: vault.watch,
	}).Middleware)
	registerRemoteEngineRoutes(engine, RemoteEngineHandlers{Engines: directory, ExpectedOrigin: "http://127.0.0.1:54447"})
	request := httptest.NewRequest(http.MethodGet, "/engines/id-of-r100/terminal/stream?ticket=x", nil)
	request.Host = "127.0.0.1:54447"
	request.Header.Set("Origin", "http://127.0.0.1:54447")
	request.AddCookie(&http.Cookie{Name: SessionCookie, Value: credentials.SessionID})
	served := make(chan struct{})
	go func() {
		defer close(served)
		engine.ServeHTTP(httptest.NewRecorder(), request)
	}()
	<-directory.opened

	vault.lock()

	if !testwait.Reached(func() bool {
		select {
		case <-directory.closed:
			return true
		default:
			return false
		}
	}) {
		t.Fatal("the forwarded stream stayed open after the vault was locked")
	}
	<-served
}

func TestSigningOutCutsAForwardedStreamThatIsAlreadyOpen(t *testing.T) {
	sessions, _, err := session.NewManager(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := sessions.JoinOrIssue("", "")
	if err != nil {
		t.Fatal(err)
	}
	directory := &holdingEngineDirectory{
		fakeEngineDirectory: &fakeEngineDirectory{engines: []string{"r100"}},
		opened:              make(chan struct{}), closed: make(chan struct{}),
	}
	engine := echo.New()
	engine.Use((Security{
		ExpectedHost: "127.0.0.1:54447", ExpectedOrigin: "http://127.0.0.1:54447",
		Sessions: sessions, WatchLock: neverLocked,
	}).Middleware)
	registerRemoteEngineRoutes(engine, RemoteEngineHandlers{Engines: directory, ExpectedOrigin: "http://127.0.0.1:54447"})
	request := httptest.NewRequest(http.MethodGet, "/engines/id-of-r100/terminal/stream?ticket=x", nil)
	request.Host = "127.0.0.1:54447"
	request.Header.Set("Origin", "http://127.0.0.1:54447")
	request.AddCookie(&http.Cookie{Name: SessionCookie, Value: credentials.SessionID})
	served := make(chan struct{})
	go func() {
		defer close(served)
		engine.ServeHTTP(httptest.NewRecorder(), request)
	}()
	<-directory.opened

	entrance := browserauth.Entrance{Sessions: sessions}
	if err := entrance.SignOut(credentials.SessionID, ""); err != nil {
		t.Fatal(err)
	}

	if !testwait.Reached(func() bool {
		select {
		case <-directory.closed:
			return true
		default:
			return false
		}
	}) {
		t.Fatal("the forwarded stream stayed open after the browser signed out")
	}
	<-served
}

func TestAddingAnEngineWhileAnInterruptedChangeWaitsPointsToItsRecovery(t *testing.T) {
	directory := &fakeEngineDirectory{addErr: storage.ErrPendingTransaction}
	recorder := send(t, remoteEnginesEngine(directory), http.MethodPost, "/api/v1/engines", `{"alias":"r100"}`, map[string]string{"Content-Type": "application/json"})
	if recorder.Code != http.StatusConflict || !strings.Contains(recorder.Body.String(), "workspace_pending_transaction") {
		t.Errorf("add = %d %s, want the recovery of the interrupted change", recorder.Code, recorder.Body.String())
	}
}
