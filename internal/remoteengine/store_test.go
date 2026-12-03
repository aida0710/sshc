package remoteengine

import (
	"errors"
	"os"
	"testing"

	"sshc/internal/storage"
)

func newStore(t *testing.T) *Store {
	t.Helper()
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	return NewStore(workspace)
}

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
		if err := store.AddEngine(alias); err != nil {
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
	if err != nil || len(engines) != 1 || engines[0] != "gpu-box" {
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
		if err := store.AddEngine(alias); err != nil {
			t.Fatal(err)
		}
	}
	if err := store.ChooseScreenPreset("r100", "phone"); err != nil {
		t.Fatal(err)
	}
	if err := store.ChooseScreenPreset("r100", "not a preset id"); !errors.Is(err, ErrInvalidStore) {
		t.Fatalf("an invalid preset id = %v, want ErrInvalidStore", err)
	}
	chosen, err := store.ScreenPresets()
	if err != nil || len(chosen) != 1 || chosen["r100"] != "phone" {
		t.Fatalf("screen presets = %v, %v", chosen, err)
	}

	if err := store.RemoveEngine("r100"); err != nil {
		t.Fatal(err)
	}
	if err := store.AddEngine("r100"); err != nil {
		t.Fatal(err)
	}
	if chosen, err := store.ScreenPresets(); err != nil || len(chosen) != 0 {
		t.Fatalf("screen presets after removing the engine = %v, %v", chosen, err)
	}
}

func TestTheChatShowsTheBackgroundImageUntilItIsTurnedOff(t *testing.T) {
	store := newStore(t)
	if shown, err := store.ShowsConversationBackground(); err != nil || !shown {
		t.Fatalf("before choosing = %v, %v; want shown", shown, err)
	}
	if err := store.ShowConversationBackground(false); err != nil {
		t.Fatal(err)
	}
	if shown, err := store.ShowsConversationBackground(); err != nil || shown {
		t.Fatalf("after turning it off = %v, %v", shown, err)
	}
	if err := store.ShowConversationBackground(true); err != nil {
		t.Fatal(err)
	}
	if shown, err := store.ShowsConversationBackground(); err != nil || !shown {
		t.Fatalf("after turning it back on = %v, %v", shown, err)
	}
}

func TestTheSessionIndicatorIsTheFrameUntilAnotherOneIsChosen(t *testing.T) {
	store := newStore(t)
	if indicator, err := store.SessionIndicator(); err != nil || indicator != SessionIndicatorFrame {
		t.Fatalf("indicator before choosing = %q, %v", indicator, err)
	}
	if err := store.ChooseSessionIndicator("banner"); !errors.Is(err, ErrInvalidStore) {
		t.Fatalf("an indicator that is not offered = %v, want ErrInvalidStore", err)
	}
	if err := store.ChooseSessionIndicator(SessionIndicatorNone); err != nil {
		t.Fatal(err)
	}
	if indicator, err := store.SessionIndicator(); err != nil || indicator != SessionIndicatorNone {
		t.Fatalf("indicator after choosing none = %q, %v", indicator, err)
	}
	if err := store.ChooseSessionIndicator(SessionIndicatorFrame); err != nil {
		t.Fatal(err)
	}
	if indicator, err := store.SessionIndicator(); err != nil || indicator != SessionIndicatorFrame {
		t.Fatalf("indicator after going back to the frame = %q, %v", indicator, err)
	}
}
