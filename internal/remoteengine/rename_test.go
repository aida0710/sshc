package remoteengine

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"sshc/internal/platform/windowsacl/acltest"
	"sshc/internal/storage"
	"sshc/internal/testwait"
)

const terminalSessionsPath = "/api/v1/terminal/sessions"

// machine は、接続先のマシンひとつと、そこへ開いた SSH の接続である。
type machine struct {
	*fakeRemoteEngine
	links chan *handoffLink
}

// renamedEngines は、接続名ごとに別のマシンへつなぐ Manager である。names は、設定の接続名からマシンを引く。
type renamedEngines struct {
	store   *Store
	manager *Manager
	names   map[string]*machine
}

func newMachine(t *testing.T) *machine {
	return &machine{fakeRemoteEngine: newFakeRemoteEngine(t), links: make(chan *handoffLink, 8)}
}

func newRenamedEngines(t *testing.T, names map[string]*machine) *renamedEngines {
	t.Helper()
	engines := &renamedEngines{store: newProductStore(t), names: names}
	engines.manager = NewManager(ManagerOptions{
		Store: engines.store, LocalVersion: "v9",
		Connect: func(_ context.Context, alias string) (Link, error) {
			reached := engines.names[alias]
			if reached == nil {
				return nil, errors.New("no connection is called " + alias)
			}
			link := &handoffLink{fakeLink: newFakeLink(reached.server.URL+"/#x", 0), handoff: reached.handoffDocument("v9")}
			reached.links <- link
			return link, nil
		},
	})
	t.Cleanup(engines.manager.Close)
	return engines
}

func (e *renamedEngines) add(t *testing.T, alias string) RunTarget {
	t.Helper()
	added, err := e.manager.AddEngine(context.Background(), alias)
	if err != nil {
		t.Fatal(err)
	}
	return added
}

// commitTo は、store のファイルの変更を、設定の保存と同じ storage のトランザクションで書く。
func commitTo(store *Store) func(*storage.Change) (storage.Result, error) {
	return func(change *storage.Change) (storage.Result, error) {
		if change == nil {
			return storage.Result{}, nil
		}
		return store.transactions.CommitAtomic(storage.Request{Operation: "config.rename", Changes: []storage.Change{*change}})
	}
}

// rename は、接続先 from の接続名を to に変える。
func (e *renamedEngines) rename(t *testing.T, from, to string) {
	t.Helper()
	renamed := e.names[from]
	delete(e.names, from)
	if renamed != nil {
		e.names[to] = renamed
	}
	if _, err := e.manager.WithRename(from, to, commitTo(e.store)); err != nil {
		t.Fatal(err)
	}
}

// ask は、runTarget への要求を取り次ぐ。
func (e *renamedEngines) ask(runTarget RunTarget) error {
	recorder := httptest.NewRecorder()
	err := e.manager.ForwardAPI(recorder, httptest.NewRequest(http.MethodGet, "/", nil), runTarget.ID, terminalSessionsPath)
	if err == nil && recorder.Code != http.StatusOK {
		return errors.New(recorder.Body.String())
	}
	return err
}

// expectReaches は、runTarget への要求が want だけに届くことを確かめる。
func (e *renamedEngines) expectReaches(t *testing.T, runTarget RunTarget, want *machine) {
	t.Helper()
	before := want.asked(terminalSessionsPath)
	if err := e.ask(runTarget); err != nil {
		t.Fatalf("a request to %+v = %v", runTarget, err)
	}
	if want.asked(terminalSessionsPath) != before+1 {
		t.Errorf("a request to %+v reached another machine", runTarget)
	}
}

func (e *renamedEngines) expectListed(t *testing.T, want ...RunTarget) {
	t.Helper()
	engines, err := e.manager.Engines()
	var listed []RunTarget
	for _, engine := range engines {
		listed = append(listed, engine.RunTarget)
	}
	if err != nil || !slices.Equal(listed, want) {
		t.Fatalf("remote sessions = %v, %v, want %v", listed, err, want)
	}
}

func TestRenamingAnAddedConnectionKeepsItsOpenLinkAndItsID(t *testing.T) {
	r100 := newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": r100})
	added := engines.add(t, "r100")
	link := <-r100.links

	engines.rename(t, "r100", "mirage")

	engines.expectListed(t, RunTarget{ID: added.ID, Alias: "mirage"})
	if !engines.manager.Connected(added.ID) {
		t.Error("the renamed remote session is not connected")
	}
	engines.expectReaches(t, added, r100)
	if len(r100.links) != 0 || link.closed() {
		t.Errorf("after the rename: %d new connections, the one in use closed: %v", len(r100.links), link.closed())
	}
}

func TestAfterARenameALostLinkIsOpenedAgainUnderTheNewName(t *testing.T) {
	r100 := newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": r100})
	added := engines.add(t, "r100")
	engines.rename(t, "r100", "mirage")

	_ = (<-r100.links).Close()
	if !testwait.Reached(func() bool { return !engines.manager.Connected(added.ID) }) {
		t.Fatal("the lost connection is still held")
	}

	// 前の接続名のままなら、その名前の接続先はもう無いので、接続できない。
	engines.expectReaches(t, added, r100)
}

// 裏にあるタブは、接続名が変わったことも、前の接続名を別の接続先が使い始めたことも、あとから知る。それまでの要求が別の
// マシンへ届いてはいけない。
func TestARequestOfAScreenThatHasNotHeardOfTheRenamesReachesTheMachineItShows(t *testing.T) {
	first, second, third := newMachine(t), newMachine(t), newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": first})
	shownFirst := engines.add(t, "r100")

	engines.rename(t, "r100", "mirage")
	engines.names["r100"] = second
	shownSecond := engines.add(t, "r100")
	engines.expectReaches(t, shownFirst, first)
	engines.expectReaches(t, shownSecond, second)

	// 使い回しが続いても、名前を入れ替えても、取り違えない。
	engines.rename(t, "r100", "pelican")
	engines.names["r100"] = third
	shownThird := engines.add(t, "r100")
	engines.rename(t, "mirage", "dunlin")
	engines.rename(t, "pelican", "mirage")
	engines.expectReaches(t, shownFirst, first)
	engines.expectReaches(t, shownSecond, second)
	engines.expectReaches(t, shownThird, third)
}

func TestARemovedEngineIsNotReachedAfterTheSameNameIsAddedAgain(t *testing.T) {
	first, second := newMachine(t), newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": first})
	shown := engines.add(t, "r100")
	if err := engines.manager.RemoveEngine(shown.ID); err != nil {
		t.Fatal(err)
	}
	engines.names["r100"] = second
	engines.add(t, "r100")

	if err := engines.ask(shown); !errors.Is(err, ErrNotAdded) {
		t.Errorf("a request to the removed engine = %v, want ErrNotAdded", err)
	}
	if second.asked(terminalSessionsPath) != 0 {
		t.Error("the request reached the machine added under the same name")
	}
}

func TestAnEngineKeepsItsIDWhenThisMachinesEngineStartsAgain(t *testing.T) {
	r100 := newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": r100})
	added := engines.add(t, "r100")
	engines.rename(t, "r100", "mirage")

	restarted := newRenamedEngines(t, engines.names)
	restarted.manager.options.Store = NewStore(StoreOptions{Workspace: engines.store.workspace, Transactions: engines.store.transactions, Random: rand.Reader})

	restarted.expectListed(t, RunTarget{ID: added.ID, Alias: "mirage"})
	restarted.expectReaches(t, added, r100)
}

// ID の無いファイル（接続名で実行先を指していたときに書いたもの）の実行先は、接続名を ID とする。画面が残した選択も
// 接続名なので、同じものを指し続ける。
func TestAnEngineWithoutAnIDIsNamedByItsFirstNameEvenAfterARename(t *testing.T) {
	first, second := newMachine(t), newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": first})
	acltest.WritePrivateFile(t, engines.store.path(), []byte(`{"schemaVersion":1,"engines":["r100"],"ports":{}}`))

	engines.rename(t, "r100", "mirage")
	engines.names["r100"] = second
	added := engines.add(t, "r100")

	engines.expectListed(t, RunTarget{ID: "r100", Alias: "mirage"}, added)
	engines.expectReaches(t, RunTarget{ID: "r100"}, first)
	engines.expectReaches(t, added, second)
}

func TestAFailedRenameLeavesTheRemoteSessionAndItsLinkUnderTheOldName(t *testing.T) {
	r100 := newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": r100})
	added := engines.add(t, "r100")
	link := <-r100.links
	refused := errors.New("the configuration could not be written")

	_, err := engines.manager.WithRename("r100", "mirage", func(*storage.Change) (storage.Result, error) {
		return storage.Result{}, refused
	})

	if !errors.Is(err, refused) {
		t.Fatalf("WithRename = %v, want the failure of the save", err)
	}
	engines.expectListed(t, added)
	engines.expectReaches(t, added, r100)
	if len(r100.links) != 0 || link.closed() {
		t.Error("the connection moved although the rename failed")
	}
}

// 中断した変更を History で完了すると、一覧だけが新しい名前になり、開いている接続は前の名前のまま残る。その名前で別の接続先を
// 足したときに、残った接続とその ID を使うと、前の接続先のマシンを操作し、同じ ID の行が2つできる。
func TestAddingUnderANameFreedByARecoveredRenameReachesTheNewMachineWithItsOwnID(t *testing.T) {
	first, second := newMachine(t), newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": first})
	shownFirst := engines.add(t, "r100")
	interrupted := errors.New("the process could not finish the change")
	if _, err := engines.manager.WithRename("r100", "mirage", func(change *storage.Change) (storage.Result, error) {
		if _, err := commitTo(engines.store)(change); err != nil {
			t.Fatal(err)
		}
		return storage.Result{}, interrupted
	}); !errors.Is(err, interrupted) {
		t.Fatalf("WithRename = %v", err)
	}
	engines.names["mirage"], engines.names["r100"] = first, second

	shownSecond := engines.add(t, "r100")

	engines.expectListed(t, RunTarget{ID: shownFirst.ID, Alias: "mirage"}, shownSecond)
	engines.expectReaches(t, shownFirst, first)
	engines.expectReaches(t, shownSecond, second)
}

// 設定から消した接続先の行は、一覧に残る。その名前へ別の接続先の名前を変えたとき、行も接続も残すと、新しい名前の行が、
// 消した接続先のマシンを操作する。変える側がリモートセッションでなくても同じである。
func TestRenamingOntoALeftoverRemoteSessionDropsTheLeftoverAndItsLink(t *testing.T) {
	for name, test := range map[string]struct{ alsoAdded bool }{
		"from a remote session":             {alsoAdded: true},
		"from a connection that is not one": {alsoAdded: false},
	} {
		t.Run(name, func(t *testing.T) {
			removed, renamed := newMachine(t), newMachine(t)
			engines := newRenamedEngines(t, map[string]*machine{"mirage": removed, "r100": renamed})
			leftover := engines.add(t, "mirage")
			var want []RunTarget
			if test.alsoAdded {
				want = []RunTarget{{ID: engines.add(t, "r100").ID, Alias: "mirage"}}
			}

			engines.rename(t, "r100", "mirage")

			engines.expectListed(t, want...)
			if link := <-removed.links; !link.closed() {
				t.Error("the connection of the removed mirage is still open")
			}
			if err := engines.ask(leftover); !errors.Is(err, ErrNotAdded) {
				t.Errorf("a request to the leftover = %v, want ErrNotAdded", err)
			}
			if test.alsoAdded {
				engines.expectReaches(t, want[0], renamed)
			}
		})
	}
}

func TestAnEngineRenamedWhileItIsBeingAddedIsAddedUnderTheNewName(t *testing.T) {
	r100 := newMachine(t)
	engines := newRenamedEngines(t, map[string]*machine{"r100": r100})
	started, proceed := make(chan struct{}), make(chan struct{})
	connect := engines.manager.options.Connect
	engines.manager.options.Connect = func(ctx context.Context, alias string) (Link, error) {
		link, err := connect(ctx, alias)
		close(started)
		<-proceed
		return link, err
	}
	type result struct {
		added RunTarget
		err   error
	}
	results := make(chan result, 1)
	go func() {
		added, err := engines.manager.AddEngine(context.Background(), "r100")
		results <- result{added, err}
	}()
	<-started

	engines.rename(t, "r100", "mirage")
	close(proceed)

	got := <-results
	if got.err != nil || got.added.Alias != "mirage" {
		t.Fatalf("AddEngine = %+v, %v, want mirage", got.added, got.err)
	}
	engines.expectListed(t, got.added)
}

func TestTheOutputOfAnActionIsReadAfterARename(t *testing.T) {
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

	if read := waitForAction(t, manager); read.Action != ActionStop || !strings.Contains(read.Output, "stopped") {
		t.Fatalf("the action after the rename = %+v", read)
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

// 受け手は、実行先とセッションの ID で待ちを見分け、接続名を見出しに出す。
func TestAWaitAfterARenameIsReportedUnderTheNewNameOfTheSameEngine(t *testing.T) {
	watched := newWatchedEngine(t)
	watched.add(t)
	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan))
	before := <-watched.reported

	if _, err := watched.manager.WithRename("r100", "mirage", commitTo(watched.manager.options.Store)); err != nil {
		t.Fatal(err)
	}
	watched.remote.waiting.replace(waitOf("one", "approve Write", waitBegan.Add(time.Minute)))

	after := <-watched.reported
	if after.String() != "mirage: one waits (approve Write)" || after.runTarget.ID != before.runTarget.ID {
		t.Errorf("reported %s for %s, want mirage for the same engine %s", after, after.runTarget.ID, before.runTarget.ID)
	}
}

func TestTheStoreMovesThePlaceThePortAndTheScreenPresetToTheNewName(t *testing.T) {
	store := newStore(t)
	for _, alias := range []string{"dunlin", "r100", "pelican"} {
		if err := store.AddEngine(named(alias)); err != nil {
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
	port, _, portErr := store.Port("mirage")
	if err := errors.Join(enginesErr, portErr); err != nil {
		t.Fatal(err)
	}
	want := []Engine{{RunTarget: named("dunlin")}, {RunTarget: RunTarget{ID: "r100", Alias: "mirage"}, ScreenPreset: "phone"}, {RunTarget: named("pelican")}}
	if !slices.Equal(engines, want) || port != 61000 {
		t.Errorf("after the rename: engines %+v, port %d", engines, port)
	}
}

// 読めないファイルには移せるものが無い。断ると、リモートセッションと関係なく、接続先の名前を変えられなくなる。
func TestABrokenStoreDoesNotStopAConnectionFromBeingRenamed(t *testing.T) {
	store := newStore(t)
	if err := store.AddEngine(named("r100")); err != nil {
		t.Fatal(err)
	}
	acltest.WritePrivateFile(t, store.path(), []byte("not json"))
	committed := false
	_, err := store.WithRename("r100", "mirage", func(change *storage.Change) (storage.Result, error) {
		committed = change == nil
		return storage.Result{}, nil
	})
	if err != nil || !committed {
		t.Fatalf("WithRename = %v, committed without a change: %v", err, committed)
	}
}

// renameStoppingFileSystem は、name への置き換えの手前で止まるプロセスを真似る。
type renameStoppingFileSystem struct {
	storage.FileSystem
	name string
}

var errStopped = errors.New("the process stopped")

func (f renameStoppingFileSystem) Rename(from, to string) error {
	if filepath.Base(to) == f.name {
		return errStopped
	}
	return f.FileSystem.Rename(from, to)
}

// 中断した変更の記録は、ファイルが記録の前か後の中身であることを当てにする。一覧だけを書き換えると、中断した変更を
// 完了することも取り消すこともできず、~/.ssh への保存がすべて断られ続ける。
func TestTheListIsNotWrittenWhileAnInterruptedRenameWaitsToBeRecovered(t *testing.T) {
	store := newStore(t)
	if err := store.AddEngine(named("r100")); err != nil {
		t.Fatal(err)
	}
	stopping, err := storage.NewWorkspace(renameStoppingFileSystem{storage.OSFileSystem{}, filepath.Base(PathRelative)}, store.workspace.Home())
	if err != nil {
		t.Fatal(err)
	}
	interrupted := storage.NewManager(stopping, time.Now, rand.Reader)
	if _, err := store.WithRename("r100", "mirage", func(change *storage.Change) (storage.Result, error) {
		return interrupted.Commit(storage.Request{Operation: "config.rename", Changes: []storage.Change{*change}})
	}); !errors.Is(err, errStopped) {
		t.Fatalf("the interrupted rename = %v", err)
	}

	for name, write := range map[string]func() error{
		"add":    func() error { return store.AddEngine(named("dunlin")) },
		"remove": func() error { return store.RemoveEngine("r100") },
		"preset": func() error { return store.ChooseScreenPreset("r100", "phone") },
		"port":   func() error { return store.Remember("r100", 61000) },
	} {
		if err := write(); !errors.Is(err, storage.ErrPendingTransaction) {
			t.Errorf("%s while a change is interrupted = %v, want ErrPendingTransaction", name, err)
		}
	}

	pending, err := store.transactions.Pending()
	if err != nil || len(pending) != 1 {
		t.Fatalf("pending = %+v, %v", pending, err)
	}
	if err := store.transactions.Rollback(pending[0].ID); err != nil {
		t.Fatalf("roll back the interrupted rename: %v", err)
	}
	if err := store.AddEngine(named("dunlin")); err != nil {
		t.Errorf("add after the recovery = %v", err)
	}
}
