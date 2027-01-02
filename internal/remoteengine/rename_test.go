package remoteengine

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"sshc/internal/storage"
	"sshc/internal/testwait"
)

// namedLink は、接続を開いたときの接続名を持つ SSH の接続である。
type namedLink struct {
	alias string
	*handoffLink
}

// renamedEngines は、どの接続名でも同じ接続先のエンジンへつなぐ Manager である。開いた接続を、開いた順に links へ
// 渡す。
type renamedEngines struct {
	store   *Store
	remote  *fakeRemoteEngine
	manager *Manager
	links   chan namedLink
}

func newRenamedEngines(t *testing.T, added ...string) *renamedEngines {
	t.Helper()
	engines := &renamedEngines{store: newStore(t), remote: newFakeRemoteEngine(t), links: make(chan namedLink, 8)}
	engines.manager = NewManager(ManagerOptions{
		Store: engines.store, LocalVersion: "v9",
		Connect: func(_ context.Context, alias string) (Link, error) {
			link := &handoffLink{fakeLink: newFakeLink(engines.remote.server.URL+"/#x", 0), handoff: engines.remote.handoffDocument("v9")}
			engines.links <- namedLink{alias, link}
			return link, nil
		},
	})
	t.Cleanup(engines.manager.Close)
	for _, alias := range added {
		if err := engines.manager.AddEngine(context.Background(), alias); err != nil {
			t.Fatal(err)
		}
	}
	return engines
}

// commitTo は、store のファイルの変更を、設定の保存と同じ storage のトランザクションで書く。
func commitTo(store *Store) func(*storage.Change) (storage.Result, error) {
	return func(change *storage.Change) (storage.Result, error) {
		if change == nil {
			return storage.Result{}, nil
		}
		transactions := storage.NewManager(store.workspace, time.Now, rand.Reader)
		return transactions.CommitAtomic(storage.Request{Operation: "config.rename", Changes: []storage.Change{*change}})
	}
}

func (e *renamedEngines) rename(t *testing.T, from, to string) {
	t.Helper()
	if _, err := e.manager.WithRename(from, to, commitTo(e.store)); err != nil {
		t.Fatal(err)
	}
}

// reach は、alias への要求を取り次ぎ、実行先まで届くことを確かめる。
func (e *renamedEngines) reach(t *testing.T, alias string) {
	t.Helper()
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	if err := e.manager.ForwardAPI(recorder, request, alias, "/api/v1/terminal/sessions"); err != nil || recorder.Code != http.StatusOK {
		t.Fatalf("a request to %s = %d, %v", alias, recorder.Code, err)
	}
}

func (e *renamedEngines) expectListed(t *testing.T, want ...string) {
	t.Helper()
	if listed, err := e.manager.Engines(); err != nil || !slices.Equal(listed, want) {
		t.Fatalf("remote sessions = %v, %v, want %v", listed, err, want)
	}
}

func (e *renamedEngines) expectNoNewLink(t *testing.T) {
	t.Helper()
	select {
	case link := <-e.links:
		t.Fatalf("another connection was opened, to %s", link.alias)
	default:
	}
}

func TestRenamingAnAddedConnectionKeepsItsOpenLinkUnderTheNewName(t *testing.T) {
	engines := newRenamedEngines(t, "r100")
	link := <-engines.links

	engines.rename(t, "r100", "mirage")

	engines.expectListed(t, "mirage")
	if !engines.manager.Connected("mirage") {
		t.Error("the renamed remote session is not connected")
	}
	engines.reach(t, "mirage")
	engines.expectNoNewLink(t)
	if link.closed() {
		t.Error("the rename closed the connection in use")
	}
}

func TestAfterARenameALostLinkIsOpenedAgainUnderTheNewName(t *testing.T) {
	engines := newRenamedEngines(t, "r100")
	link := <-engines.links
	engines.rename(t, "r100", "mirage")

	_ = link.Close()
	if !testwait.Reached(func() bool { return !engines.manager.Connected("mirage") }) {
		t.Fatal("the lost connection is still held")
	}
	engines.reach(t, "mirage")

	if again := <-engines.links; again.alias != "mirage" {
		t.Errorf("connected again to %s, want mirage", again.alias)
	}
}

// 接続名が変わったことをまだ知らない画面は、前の接続名で要求を送る。
func TestARequestUnderTheFormerNameReachesTheRenamedEngineOverTheSameLink(t *testing.T) {
	engines := newRenamedEngines(t, "r100")
	<-engines.links
	engines.rename(t, "r100", "mirage")
	engines.rename(t, "mirage", "pelican")

	engines.reach(t, "r100")
	engines.reach(t, "mirage")

	engines.expectNoNewLink(t)
	if former := engines.manager.FormerNames("pelican"); !slices.Equal(former, []string{"r100", "mirage"}) {
		t.Errorf("former names = %v, want r100 and mirage", former)
	}
}

func TestTheFormerNameBelongsToAnotherConnectionOnceThatOneIsAdded(t *testing.T) {
	engines := newRenamedEngines(t, "r100")
	<-engines.links
	engines.rename(t, "r100", "mirage")

	if err := engines.manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}

	if link := <-engines.links; link.alias != "r100" {
		t.Errorf("the added engine was connected as %s, want its own connection", link.alias)
	}
	engines.expectListed(t, "mirage", "r100")
	if name := engines.manager.CurrentName("r100"); name != "r100" {
		t.Errorf("r100 stands for %s, want the connection added under that name", name)
	}
	// 接続名が変わったことをまだ知らない画面が、前の r100 を mirage だと分かるように、前の名前は残す。
	if former := engines.manager.FormerNames("mirage"); !slices.Equal(former, []string{"r100"}) {
		t.Errorf("former names of mirage = %v, want r100", former)
	}
}

// 前の接続名を別の接続先が使ったあとで外すと、その名前はどの実行先も指さない。前に同じ名前だった接続先へ届けると、
// 外した実行先を出していた画面が、別のマシンを操作する。
func TestRemovingTheEngineThatTookAFormerNameLeavesThatNamePointingNowhere(t *testing.T) {
	engines := newRenamedEngines(t, "r100")
	engines.rename(t, "r100", "mirage")
	if err := engines.manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	if err := engines.manager.RemoveEngine("r100"); err != nil {
		t.Fatal(err)
	}

	err := engines.manager.ForwardAPI(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil), "r100", "/api/v1/terminal/sessions")

	if !errors.Is(err, ErrNotAdded) {
		t.Errorf("a request to the removed r100 = %v, want ErrNotAdded", err)
	}
}

func TestRenamingBackLeavesNoFormerNameForTheNameInUse(t *testing.T) {
	engines := newRenamedEngines(t, "r100")
	engines.rename(t, "r100", "mirage")
	engines.rename(t, "mirage", "r100")
	if former := engines.manager.FormerNames("r100"); !slices.Equal(former, []string{"mirage"}) {
		t.Errorf("former names = %v, want mirage only", former)
	}
}

func TestAFailedRenameLeavesTheRemoteSessionAndItsLinkUnderTheOldName(t *testing.T) {
	engines := newRenamedEngines(t, "r100")
	link := <-engines.links
	refused := errors.New("the configuration could not be written")

	_, err := engines.manager.WithRename("r100", "mirage", func(*storage.Change) (storage.Result, error) {
		return storage.Result{}, refused
	})

	if !errors.Is(err, refused) {
		t.Fatalf("WithRename = %v, want the failure of the save", err)
	}
	engines.expectListed(t, "r100")
	engines.reach(t, "r100")
	engines.expectNoNewLink(t)
	if link.closed() || engines.manager.Connected("mirage") {
		t.Error("the connection moved although the rename failed")
	}
}

// 設定から消した接続先の行は、一覧に残る。その名前へ別の接続先の名前を変えたとき、消した接続先への接続を使い続けると、
// 新しい名前の画面が別のマシンを操作する。
func TestRenamingOntoALeftoverRemoteSessionDropsItsLink(t *testing.T) {
	engines := newRenamedEngines(t, "mirage", "r100")
	leftover, renamed := <-engines.links, <-engines.links

	engines.rename(t, "r100", "mirage")

	engines.expectListed(t, "mirage")
	if !leftover.closed() {
		t.Error("the connection of the removed mirage is still open")
	}
	engines.reach(t, "mirage")
	engines.expectNoNewLink(t)
	if renamed.closed() {
		t.Error("the connection of the renamed r100 was closed")
	}
}

func TestAnEngineRenamedWhileItIsBeingAddedIsAddedUnderTheNewName(t *testing.T) {
	engines := newRenamedEngines(t)
	started, proceed := make(chan struct{}), make(chan struct{})
	connect := engines.manager.options.Connect
	engines.manager.options.Connect = func(ctx context.Context, alias string) (Link, error) {
		close(started)
		<-proceed
		return connect(ctx, alias)
	}
	added := make(chan error, 1)
	go func() { added <- engines.manager.AddEngine(context.Background(), "r100") }()
	<-started

	engines.rename(t, "r100", "mirage")
	close(proceed)

	if err := <-added; err != nil {
		t.Fatal(err)
	}
	engines.expectListed(t, "mirage")
}

func TestTheOutputOfAnActionIsReadUnderTheNewNameAfterARename(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	link := &controlLink{run: writeResult(RunResult{Stdout: []byte("stopped\n")})}
	manager := newControlManager(t, remote, link)
	if _, err := manager.StartAction(context.Background(), "r100", ActionStop); err != nil {
		t.Fatal(err)
	}
	waitForAction(t, manager)

	if _, err := manager.WithRename("r100", "mirage", commitTo(manager.options.Store)); err != nil {
		t.Fatal(err)
	}

	read, err := manager.ActionLog("mirage", 0, actionOutputCapacity)
	if err != nil || read.Action != ActionStop || !strings.Contains(read.Output, "stopped") {
		t.Fatalf("the action after the rename = %+v, %v", read, err)
	}
}

// ブラウザの保存は中継のポートごとに分かれるので、接続名を変えてもポートを変えない。
func TestTheRelayKeepsItsPortAndItsLinkAfterARename(t *testing.T) {
	store := newStore(t)
	fixture := newManagerFixture(t, store)
	before := relayBase(t, fixture.open(t))

	if _, err := fixture.manager.WithRename("r100", "mirage", commitTo(store)); err != nil {
		t.Fatal(err)
	}

	opened, err := fixture.manager.Open(context.Background(), "mirage")
	if err != nil {
		t.Fatal(err)
	}
	if after := relayBase(t, opened); after != before {
		t.Errorf("the relay moved from %s to %s", before, after)
	}
	if connects := fixture.connects.Load(); connects != 1 {
		t.Errorf("connected %d times, want the same connection", connects)
	}
	if port, found, err := store.Port("r100"); err != nil || found {
		t.Errorf("the old name still holds port %d, %v", port, err)
	}
}

func TestWhoeverFollowsRenamesIsToldOnlyOfTheConnectionsInUse(t *testing.T) {
	engines := newRenamedEngines(t, "r100")
	var told []string
	engines.manager.WhenRenamed(func(from, to string) { told = append(told, from+" "+to) })

	engines.rename(t, "dunlin", "pelican")
	engines.rename(t, "r100", "mirage")

	if !slices.Equal(told, []string{"r100 mirage"}) {
		t.Errorf("told of %v, want the remote session only", told)
	}
}

// 受け手は接続名とセッションの ID で待ちを見分けるので、待ちは、始まったと知らせた接続名で終える。
func TestAWaitThatBeganBeforeARenameEndsUnderTheOldNameAndTheNextOneBeginsUnderTheNew(t *testing.T) {
	watched := newWatchedEngine(t)
	watched.add(t)
	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan))
	watched.expect(t, "r100: one waits (approve Bash)")

	if _, err := watched.manager.WithRename("r100", "mirage", commitTo(watched.manager.options.Store)); err != nil {
		t.Fatal(err)
	}
	watched.remote.waiting.replace(waitOf("one", "approve Write", waitBegan.Add(time.Minute)))

	watched.expect(t, "r100: one no longer waits")
	watched.expect(t, "mirage: one waits (approve Write)")
}

func TestTheStoreMovesThePlaceThePortAndTheScreenPresetToTheNewName(t *testing.T) {
	store := newStore(t)
	for _, alias := range []string{"dunlin", "r100", "pelican"} {
		if err := store.AddEngine(alias); err != nil {
			t.Fatal(err)
		}
	}
	if err := errors.Join(store.Remember("r100", 61000), store.ChooseScreenPreset("r100", "phone")); err != nil {
		t.Fatal(err)
	}

	if _, err := store.WithRename("r100", "mirage", commitTo(store)); err != nil {
		t.Fatal(err)
	}

	engines, enginesErr := store.Engines()
	presets, presetsErr := store.ScreenPresets()
	port, _, portErr := store.Port("mirage")
	if err := errors.Join(enginesErr, presetsErr, portErr); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(engines, []string{"dunlin", "mirage", "pelican"}) || presets["mirage"] != "phone" || len(presets) != 1 || port != 61000 {
		t.Errorf("after the rename: engines %v, presets %v, port %d", engines, presets, port)
	}
}

// 読めないファイルには移せるものが無い。断ると、リモートセッションと関係なく、接続先の名前を変えられなくなる。
func TestABrokenStoreDoesNotStopAConnectionFromBeingRenamed(t *testing.T) {
	store := newStore(t)
	if err := store.AddEngine("r100"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(store.path(), []byte("not json"), 0o600); err != nil {
		t.Fatal(err)
	}
	committed := false
	_, err := store.WithRename("r100", "mirage", func(change *storage.Change) (storage.Result, error) {
		committed = change == nil
		return storage.Result{}, nil
	})
	if err != nil || !committed {
		t.Fatalf("WithRename = %v, committed without a change: %v", err, committed)
	}
}
