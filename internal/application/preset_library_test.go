package application

import (
	"errors"
	"maps"
	"slices"
	"testing"
)

// nameWithBidirectionalControl は、双方向制御文字（U+202E）のある名前である。画面では後ろの字が逆の順に並ぶ。
const nameWithBidirectionalControl = "夜\u202e港"

// presetLibraryUnderTest は、名前の付いたプリセットの一覧1種類を、テストから読み書きする仕方である。
type presetLibraryUnderTest[T any] struct {
	sample func(id, name string) T
	// withOtherContents は、名前のほかの中身を変えたプリセットを返す。
	withOtherContents func(T) T
	name              func(T) string
	library           func(*Metadata) *[]T
	set               func(service *Service, base, presets []T) (SaveResult, error)
	invalid           error
}

var terminalPalettesUnderTest = presetLibraryUnderTest[TerminalPalette]{
	sample: func(id, name string) TerminalPalette {
		palette := testTerminalPalette()
		palette.ID, palette.Name = id, name
		return palette
	},
	withOtherContents: func(palette TerminalPalette) TerminalPalette {
		palette.Colors.Red = "#ff0000"
		return palette
	},
	name:    func(palette TerminalPalette) string { return palette.Name },
	library: func(metadata *Metadata) *[]TerminalPalette { return &metadata.TerminalPalettes },
	set: func(service *Service, base, palettes []TerminalPalette) (SaveResult, error) {
		return service.SetTerminalPalettes(base, palettes)
	},
	invalid: ErrTerminalPalettes,
}

var shortcutPresetsUnderTest = presetLibraryUnderTest[ShortcutPreset]{
	sample: func(id, name string) ShortcutPreset {
		preset := testShortcutPreset()
		preset.ID, preset.Name = id, name
		return preset
	},
	withOtherContents: func(preset ShortcutPreset) ShortcutPreset {
		preset.Bindings = maps.Clone(preset.Bindings)
		preset.Bindings["palette"] = []string{"Ctrl+P"}
		return preset
	},
	name:    func(preset ShortcutPreset) string { return preset.Name },
	library: func(metadata *Metadata) *[]ShortcutPreset { return &metadata.ShortcutPresets },
	set: func(service *Service, base, presets []ShortcutPreset) (SaveResult, error) {
		return service.SetShortcutPresets(base, presets)
	},
	invalid: ErrShortcutPresets,
}

var keyBarPresetsUnderTest = presetLibraryUnderTest[KeyBarPreset]{
	sample: func(id, name string) KeyBarPreset {
		preset := testKeyBarPreset()
		preset.ID, preset.Name = id, name
		return preset
	},
	withOtherContents: func(preset KeyBarPreset) KeyBarPreset {
		preset.Keys = []KeyBarKey{{Key: "Escape"}}
		return preset
	},
	name:    func(preset KeyBarPreset) string { return preset.Name },
	library: func(metadata *Metadata) *[]KeyBarPreset { return &metadata.KeyBarPresets },
	set: func(service *Service, base, presets []KeyBarPreset) (SaveResult, error) {
		return service.SetKeyBarPresets(base, presets)
	},
	invalid: ErrKeyBarPresets,
}

func TestANewOrChangedPresetNameWithABidirectionalControlIsRefused(t *testing.T) {
	t.Run("terminal palettes", func(t *testing.T) { checkEnteredPresetNameIsRefused(t, terminalPalettesUnderTest) })
	t.Run("shortcut presets", func(t *testing.T) { checkEnteredPresetNameIsRefused(t, shortcutPresetsUnderTest) })
	t.Run("key bar presets", func(t *testing.T) { checkEnteredPresetNameIsRefused(t, keyBarPresetsUnderTest) })
}

func checkEnteredPresetNameIsRefused[T any](t *testing.T, library presetLibraryUnderTest[T]) {
	t.Helper()
	service, _ := newTerminalService(t)
	stored := []T{library.sample("harbor", "港")}
	if _, err := library.set(service, nil, stored); err != nil {
		t.Fatal(err)
	}

	added := append(slices.Clone(stored), library.sample("night", nameWithBidirectionalControl))
	if _, err := library.set(service, stored, added); !errors.Is(err, library.invalid) {
		t.Errorf("a new preset with the name was saved: %v", err)
	}
	renamed := []T{library.sample("harbor", nameWithBidirectionalControl)}
	if _, err := library.set(service, stored, renamed); !errors.Is(err, library.invalid) {
		t.Errorf("a preset renamed to the name was saved: %v", err)
	}
}

// 入口で断る前に保存した名前は、読むときに捨てず、名前を変えない保存も断らない。断ると、その1件のために、
// ほかのプリセットの保存まで止まる。
func TestAPresetNameSavedWithABidirectionalControlIsKeptUntilItIsRenamed(t *testing.T) {
	t.Run("terminal palettes", func(t *testing.T) { checkStoredPresetNameIsKept(t, terminalPalettesUnderTest) })
	t.Run("shortcut presets", func(t *testing.T) { checkStoredPresetNameIsKept(t, shortcutPresetsUnderTest) })
	t.Run("key bar presets", func(t *testing.T) { checkStoredPresetNameIsKept(t, keyBarPresetsUnderTest) })
}

func checkStoredPresetNameIsKept[T any](t *testing.T, library presetLibraryUnderTest[T]) {
	t.Helper()
	service, _ := newTerminalService(t)
	stored := []T{library.sample("night", nameWithBidirectionalControl)}
	_, err := service.changeMetadata("test.stored", func(metadata *Metadata) error {
		*library.library(metadata) = stored
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	read, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	if kept := *library.library(&read); len(kept) != 1 || library.name(kept[0]) != nameWithBidirectionalControl {
		t.Fatalf("read presets = %#v, want the stored one kept", kept)
	}
	besideAnother := []T{library.withOtherContents(stored[0]), library.sample("harbor", "港")}
	if _, err := library.set(service, stored, besideAnother); err != nil {
		t.Fatalf("editing the preset under the stored name and adding another: %v", err)
	}
	withAnotherControl := []T{library.sample("night", "港\u202e夜"), library.sample("harbor", "港")}
	if _, err := library.set(service, besideAnother, withAnotherControl); !errors.Is(err, library.invalid) {
		t.Fatalf("the stored name was changed to another name with a control: %v", err)
	}
	renamed := []T{library.sample("night", "夜"), library.sample("harbor", "港")}
	if _, err := library.set(service, besideAnother, renamed); err != nil {
		t.Fatalf("renaming the stored name: %v", err)
	}
}
