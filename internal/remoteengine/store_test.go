package remoteengine

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"sshc/internal/platform/windowsacl/acltest"
	"sshc/internal/storage"
)

// newStore は、接続名をそのまま実行先の ID にする Store である。試験が、足した実行先を接続名で指せるようにする。
// 接続名と ID が分かれることを確かめる試験は、newProductStore を使う。
func newStore(t *testing.T) *Store {
	t.Helper()
	store := newProductStore(t)
	store.newID = func(alias string, _ func(string) bool) (string, error) { return alias, nil }
	return store
}

// 一時フォルダは、先にシンボリックリンクを解決しておく。macOS の一時フォルダはリンクの先にあり、Workspace は ~/.ssh が
// あるときだけ解決するので、~/.ssh ができる前と後に開いた2つの Workspace のパスが食い違う。
func newProductStore(t *testing.T) *Store {
	t.Helper()
	home, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	return NewStore(StoreOptions{Workspace: workspace, Transactions: storage.NewManager(workspace, time.Now, rand.Reader), Random: rand.Reader})
}

// named は、接続名と同じ ID の実行先である。
func named(alias string) RunTarget { return RunTarget{ID: alias, Alias: alias} }

func TestARememberedPortIsReturnedForItsAliasOnly(t *testing.T) {
	store := newStore(t)
	if err := store.Remember("r100", 61000); err != nil {
		t.Fatal(err)
	}
	port, found, err := store.Port("r100")
	if err != nil || !found || port != 61000 {
		t.Fatalf("Port(r100) = %d, %v, %v", port, found, err)
	}
	if _, found, err := store.Port("other"); err != nil || found {
		t.Fatalf("Port(other) found = %v, %v", found, err)
	}
}

func TestABrokenPortsFileIsReportedRatherThanReplaced(t *testing.T) {
	store := newStore(t)
	if err := store.Remember("r100", 61000); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(store.path(), []byte(`{"schemaVersion":1,"ports":{"r100":0}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, _, err := store.Port("r100"); !errors.Is(err, ErrInvalidStore) {
		t.Fatalf("Port = %v, want ErrInvalidStore", err)
	}
}

func TestAddedEnginesAreKeptInOrderAndRemovedWithoutTouchingPorts(t *testing.T) {
	store := newStore(t)
	for _, alias := range []string{"r100", "gpu-box", "r100"} {
		if err := store.AddEngine(named(alias)); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.Remember("r100", 61000); err != nil {
		t.Fatal(err)
	}
	if err := store.RemoveEngine("r100"); err != nil {
		t.Fatal(err)
	}
	engines, err := store.Engines()
	if err != nil || len(engines) != 1 || engines[0].Alias != "gpu-box" {
		t.Fatalf("engines = %v, %v", engines, err)
	}
	if port, found, err := store.Port("r100"); err != nil || !found || port != 61000 {
		t.Fatalf("port after removing the engine = %d, %v, %v", port, found, err)
	}
}

func TestAScreenPresetIsKeptForAnAddedEngineAndForgottenWhenTheEngineIsRemoved(t *testing.T) {
	store := newStore(t)
	if err := store.ChooseScreenPreset("r100", "phone"); !errors.Is(err, ErrNotAdded) {
		t.Fatalf("choosing for an engine that was not added = %v, want ErrNotAdded", err)
	}
	for _, alias := range []string{"r100", "mirage"} {
		if err := store.AddEngine(named(alias)); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.ChooseScreenPreset("r100", "phone"); err != nil {
		t.Fatal(err)
	}
	if err := store.ChooseScreenPreset("r100", "not a preset id"); !errors.Is(err, ErrInvalidStore) {
		t.Fatalf("an invalid preset id = %v, want ErrInvalidStore", err)
	}
	engines, err := store.Engines()
	if err != nil || len(engines) != 2 || engines[0].ScreenPreset != "phone" || engines[1].ScreenPreset != "" {
		t.Fatalf("engines after choosing for r100 = %+v, %v", engines, err)
	}

	if err := store.RemoveEngine("r100"); err != nil {
		t.Fatal(err)
	}
	if err := store.AddEngine(named("r100")); err != nil {
		t.Fatal(err)
	}
	if engines, err := store.Engines(); err != nil || len(engines) != 2 || engines[0].ScreenPreset != "" || engines[1].ScreenPreset != "" {
		t.Fatalf("engines after removing and adding r100 = %+v, %v", engines, err)
	}
}

// 1件の ID が壊れているために一覧全体を読めなくすると、ほかのリモートセッションも使えず、画面から直すこともできない。
func TestABrokenIDAffectsOnlyTheRemoteSessionsItNames(t *testing.T) {
	dunlin := RunTarget{ID: "id-of-dunlin", Alias: "dunlin"}
	for name, test := range map[string]struct {
		engines, ids string
		want         []RunTarget
	}{
		"an ID of a connection that is not listed is ignored": {
			engines: `"r100","dunlin"`, ids: `"dunlin":"id-of-dunlin","pelican":"id-of-pelican"`,
			want: []RunTarget{named("r100"), dunlin},
		},
		"an ID with unusable characters is replaced by the connection name": {
			engines: `"r100","mirage","dunlin"`, ids: `"r100":"../r 100","mirage":"","dunlin":"id-of-dunlin"`,
			want: []RunTarget{named("r100"), named("mirage"), dunlin},
		},
		"an ID that two connections share points to neither": {
			engines: `"r100","mirage","dunlin"`, ids: `"r100":"shared","mirage":"shared","dunlin":"id-of-dunlin"`,
			want: []RunTarget{named("r100"), named("mirage"), dunlin},
		},
		"a connection whose name is the ID of another is left out": {
			engines: `"r100","mirage","dunlin"`, ids: `"mirage":"r100","dunlin":"id-of-dunlin"`,
			want: []RunTarget{{ID: "r100", Alias: "mirage"}, dunlin},
		},
	} {
		t.Run(name, func(t *testing.T) {
			store := newProductStore(t)
			acltest.WritePrivateFile(t, store.path(), []byte(
				`{"schemaVersion":1,"engines":[`+test.engines+`],"ids":{`+test.ids+`},"ports":{},"screenPresets":{"r100":"phone"}}`))

			engines, err := store.Engines()
			var listed []RunTarget
			for _, engine := range engines {
				listed = append(listed, engine.RunTarget)
			}
			if err != nil || !slices.Equal(listed, test.want) {
				t.Fatalf("remote sessions = %v, %v, want %v", listed, err, test.want)
			}
		})
	}
}

func TestAConnectionLeftOutForItsIDCanBeAddedAgain(t *testing.T) {
	store := newProductStore(t)
	acltest.WritePrivateFile(t, store.path(), []byte(`{"schemaVersion":1,"engines":["r100","mirage"],"ids":{"mirage":"r100"},"ports":{}}`))

	added, err := store.RunTargetFor("r100")
	if err != nil {
		t.Fatal(err)
	}
	if err := store.AddEngine(added); err != nil {
		t.Fatal(err)
	}
	engines, err := store.Engines()
	if err != nil || len(engines) != 2 || engines[0].RunTarget != (RunTarget{ID: "r100", Alias: "mirage"}) || engines[1].RunTarget != added || added.ID == "r100" {
		t.Fatalf("remote sessions = %+v, %v, added %+v", engines, err, added)
	}
}

func TestAnIDInUseIsNotGivenToAnotherConnection(t *testing.T) {
	store := newProductStore(t)
	if err := store.AddEngine(RunTarget{ID: "id-of-r100", Alias: "r100"}); err != nil {
		t.Fatal(err)
	}
	if err := store.AddEngine(RunTarget{ID: "id-of-r100", Alias: "mirage"}); err == nil {
		t.Error("two connections were given the same ID")
	}
	if engines, err := store.Engines(); err != nil || len(engines) != 1 || engines[0].RunTarget != (RunTarget{ID: "id-of-r100", Alias: "r100"}) {
		t.Fatalf("remote sessions = %+v, %v", engines, err)
	}
}
