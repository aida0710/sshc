package application

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"

	"sshc/internal/validate"
)

func testShortcutPreset() ShortcutPreset {
	bindings := map[string][]string{}
	for _, a := range validate.ShortcutActions {
		bindings[a] = []string{}
	}
	bindings["palette"] = []string{"Ctrl+K", "Meta+K"}
	return ShortcutPreset{ID: "test-preset", Name: "Work", Bindings: bindings}
}
func TestShortcutPresetsPreserveOtherSettingsAndRejectStaleWrites(t *testing.T) {
	s, _ := newTerminalService(t)
	if err := setStandardTerminal(t, s, EmbeddedTerminal{FontSize: 18}); err != nil {
		t.Fatal(err)
	}
	first := []ShortcutPreset{testShortcutPreset()}
	if _, err := s.SetShortcutPresets(nil, first); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetShortcutPresets(nil, nil); !errors.Is(err, ErrShortcutConflict) {
		t.Fatalf("stale delete: %v", err)
	}
	stored, _, err := s.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	if stored.Presets[0].Terminal.FontSize != 18 || !reflect.DeepEqual(stored.ShortcutPresets, first) {
		t.Fatal("settings lost")
	}
	if _, err := s.SetShortcutPresets(first, nil); err != nil {
		t.Fatal(err)
	}
}
func TestShortcutPresetsRejectConflictsAndMalformedBindings(t *testing.T) {
	for _, invalid := range []string{"Ctrl+K", "Shift+A", "Ctrl+Alt+Alt+X", "A", "Ctrl+f"} {
		p := testShortcutPreset()
		p.Bindings["home"] = []string{invalid}
		if !errors.Is(validateShortcutPresets([]ShortcutPreset{p}), ErrShortcutPresets) {
			t.Errorf("accepted %q", invalid)
		}
	}
	p := testShortcutPreset()
	delete(p.Bindings, "copy")
	if validateShortcutPresets([]ShortcutPreset{p}) == nil {
		t.Fatal("missing action accepted")
	}
}

// 画面はファンクションキーを修飾なしでも Shift などの修飾付きでも記録する。
// 保存がそれを断ると、ユーザーは理由の分からない保存の失敗を見る。
func TestShortcutPresetsAcceptFunctionKeysWithAnyModifiers(t *testing.T) {
	p := testShortcutPreset()
	p.Bindings["home"] = []string{"F2", "Shift+F2", "Ctrl+Shift+F13"}
	p.Bindings["sftp"] = []string{"F24"}
	if err := validateShortcutPresets([]ShortcutPreset{p}); err != nil {
		t.Fatalf("function keys were refused: %v", err)
	}
}

// A preset saved before the prompt actions were added binds none of them. It is
// read with them unassigned, so the preset the user made stays, and a binding of
// an action no longer offered is left out.
func TestAPresetSavedBeforeAnActionWasAddedIsReadWithItUnassigned(t *testing.T) {
	old := testShortcutPreset()
	old.ID, old.Name = "before-prompts", "Before prompts"
	delete(old.Bindings, "previousPrompt")
	delete(old.Bindings, "nextPrompt")
	old.Bindings["viMode"] = []string{"Ctrl+Shift+Space"}
	metadata := NewMetadata()
	metadata.ShortcutPresets = []ShortcutPreset{old}
	encoded, err := json.Marshal(metadata)
	if err != nil {
		t.Fatal(err)
	}

	read, err := DecodeMetadata(encoded)
	if err != nil {
		t.Fatal(err)
	}
	if len(read.ShortcutPresets) != 1 || read.ShortcutPresets[0].ID != old.ID {
		t.Fatalf("presets = %+v, want the one saved before the actions were added", read.ShortcutPresets)
	}
	bindings := read.ShortcutPresets[0].Bindings
	if keys, ok := bindings["previousPrompt"]; !ok || len(keys) != 0 {
		t.Fatalf("previousPrompt = %v, %v; want it unassigned", keys, ok)
	}
	if _, ok := bindings["viMode"]; ok {
		t.Fatal("the binding of an action no longer offered was kept")
	}
	if !reflect.DeepEqual(bindings["palette"], []string{"Ctrl+K", "Meta+K"}) {
		t.Fatalf("palette = %v, want the chords the user chose", bindings["palette"])
	}
	if _, err := EncodeMetadata(read); err != nil {
		t.Fatalf("saving after the read refused: %v", err)
	}
}

// A preset that still breaks the rules once its actions are filled in (the same
// chord twice) is dropped, so it cannot make every later save refuse.
func TestAPresetWithTheSameChordTwiceIsDroppedWhenMetadataIsRead(t *testing.T) {
	current := testShortcutPreset()
	broken := testShortcutPreset()
	broken.ID = "broken"
	broken.Bindings["home"] = []string{"Ctrl+K"}
	metadata := NewMetadata()
	metadata.ShortcutPresets = []ShortcutPreset{broken, current}
	encoded, err := json.Marshal(metadata)
	if err != nil {
		t.Fatal(err)
	}

	read, err := DecodeMetadata(encoded)
	if err != nil {
		t.Fatal(err)
	}
	if len(read.ShortcutPresets) != 1 || read.ShortcutPresets[0].ID != current.ID {
		t.Fatalf("presets = %+v, want only the valid one", read.ShortcutPresets)
	}
}
