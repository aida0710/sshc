package application

import (
	"errors"
	"fmt"
	"reflect"
	"slices"
	"testing"
)

// editStandardPreset は、標準のプリセットを読み、change で変えて書く。
func editStandardPreset(t *testing.T, service *Service, change func(*SettingsPreset)) error {
	t.Helper()
	stored, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	base := stored.Presets[0]
	next := base
	change(&next)
	_, err = service.SetPreset(base, next)
	return err
}

func TestANewMetadataHasOnlyTheStandardPreset(t *testing.T) {
	service, _ := newTerminalService(t)

	stored, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}

	if len(stored.Presets) != 1 || stored.Presets[0].ID != DefaultPresetID || stored.Presets[0].Name != "" {
		t.Fatalf("presets = %+v, want only the standard preset", stored.Presets)
	}
}

func TestPresetsAreAddedRenamedAndRemovedAsAWholeList(t *testing.T) {
	service, _ := newTerminalService(t)
	stored, _, _ := service.metadata.Load()
	phone := SettingsPreset{ID: "phone", Name: "スマホ", Terminal: &EmbeddedTerminal{FontSize: 12}}

	if _, err := service.SetPresets(stored.Presets, append(stored.Presets, phone)); err != nil {
		t.Fatal(err)
	}
	added, _, _ := service.metadata.Load()
	renamed := append([]SettingsPreset(nil), added.Presets...)
	renamed[1].Name = "Phone"
	if _, err := service.SetPresets(added.Presets, renamed); err != nil {
		t.Fatal(err)
	}
	if _, err := service.SetPresets(renamed, renamed[:1]); err != nil {
		t.Fatal(err)
	}

	final, _, _ := service.metadata.Load()
	if len(final.Presets) != 1 {
		t.Fatalf("presets = %+v, want the phone preset removed", final.Presets)
	}
}

func TestAListThatChangedSinceItWasReadIsRefused(t *testing.T) {
	service, _ := newTerminalService(t)
	stored, _, _ := service.metadata.Load()
	stale := stored.Presets
	if _, err := service.SetPresets(stale, append(stale, SettingsPreset{ID: "phone", Name: "スマホ"})); err != nil {
		t.Fatal(err)
	}

	_, err := service.SetPresets(stale, append(stale, SettingsPreset{ID: "desk", Name: "PC"}))

	if !errors.Is(err, ErrSettingsChanged) {
		t.Fatalf("err = %v, want ErrSettingsChanged", err)
	}
}

func TestTheStandardPresetCannotBeRemovedRenamedOrMoved(t *testing.T) {
	service, _ := newTerminalService(t)
	stored, _, _ := service.metadata.Load()
	phone := SettingsPreset{ID: "phone", Name: "スマホ"}

	for name, presets := range map[string][]SettingsPreset{
		"removed": {phone},
		"renamed": {{ID: DefaultPresetID, Name: "標準"}},
		"moved":   {phone, stored.Presets[0]},
	} {
		if _, err := service.SetPresets(stored.Presets, presets); !errors.Is(err, ErrPresets) {
			t.Fatalf("%s: err = %v, want ErrPresets", name, err)
		}
	}
}

func TestEditingOnePresetIsNotRefusedWhenAnotherPresetChanged(t *testing.T) {
	service, _ := newTerminalService(t)
	stored, _, _ := service.metadata.Load()
	if _, err := service.SetPresets(stored.Presets, append(stored.Presets, SettingsPreset{ID: "phone", Name: "スマホ"})); err != nil {
		t.Fatal(err)
	}
	withPhone, _, _ := service.metadata.Load()
	phoneBase := withPhone.Presets[1]
	if err := editStandardPreset(t, service, func(preset *SettingsPreset) {
		preset.Terminal = &EmbeddedTerminal{FontSize: 15}
	}); err != nil {
		t.Fatal(err)
	}

	phone := phoneBase
	phone.Terminal = &EmbeddedTerminal{FontSize: 12}
	if _, err := service.SetPreset(phoneBase, phone); err != nil {
		t.Fatalf("editing the phone preset after the standard one changed: %v", err)
	}
}

func TestEditingAPresetThatChangedSinceItWasReadIsRefused(t *testing.T) {
	service, _ := newTerminalService(t)
	stored, _, _ := service.metadata.Load()
	stale := stored.Presets[0]
	if err := editStandardPreset(t, service, func(preset *SettingsPreset) {
		preset.Terminal = &EmbeddedTerminal{FontSize: 15}
	}); err != nil {
		t.Fatal(err)
	}

	next := stale
	next.Terminal = &EmbeddedTerminal{FontSize: 20}
	if _, err := service.SetPreset(stale, next); !errors.Is(err, ErrSettingsChanged) {
		t.Fatalf("err = %v, want ErrSettingsChanged", err)
	}
}

func TestEditingAPresetCannotRenameIt(t *testing.T) {
	service, _ := newTerminalService(t)
	stored, _, _ := service.metadata.Load()
	if _, err := service.SetPresets(stored.Presets, append(stored.Presets, SettingsPreset{ID: "phone", Name: "スマホ"})); err != nil {
		t.Fatal(err)
	}
	withPhone, _, _ := service.metadata.Load()

	renamed := withPhone.Presets[1]
	renamed.Name = "Phone"
	if _, err := service.SetPreset(withPhone.Presets[1], renamed); !errors.Is(err, ErrSettingsChanged) {
		t.Fatalf("err = %v, want ErrSettingsChanged", err)
	}
}

// 前のバージョンが書いた欄の幅と Home の表示形式（今はブラウザに置く）が残っていても、プリセットはほかの値を
// 保って読め、そのまま保存できる。
func TestAPresetHoldingTheOldLayoutValuesKeepsItsOtherSettings(t *testing.T) {
	contents := fmt.Sprintf(`{"schemaVersion":%d,"presets":[{"id":"default","interface":{"touchMode":"touch","navigationWidth":300,"homeView":"list"}}]}`, MetadataSchemaVersion)

	metadata, err := DecodeMetadata([]byte(contents))
	if err != nil {
		t.Fatal(err)
	}
	if got := metadata.Presets[0].Interface; got == nil || got.TouchMode != "touch" {
		t.Fatalf("interface = %+v, want the touch mode kept", got)
	}
	if err := ValidateMetadata(metadata); err != nil {
		t.Fatalf("the preset cannot be saved: %v", err)
	}
}

func TestInterfaceSettingsOutOfRangeAreRefused(t *testing.T) {
	for name, settings := range map[string]InterfaceSettings{
		"touch mode":                {TouchMode: "auto"},
		"sound":                     {NotificationSound: &NotificationSound{Sound: "siren", Volume: 50}},
		"volume":                    {NotificationSound: &NotificationSound{Sound: "bell", Volume: 101}},
		"shortcuts":                 {ShortcutPreset: "../x"},
		"localhost link forwarding": {LocalhostLinkForwarding: "always"},
		"joystick delay":            {JoystickRepeatDelayMilliseconds: 50},
		"joystick up and down":      {JoystickVerticalRepeatsPerSecond: 120},
		"joystick left and right":   {JoystickHorizontalRepeatsPerSecond: -1},
	} {
		if err := validateInterfaceSettings(&settings); !errors.Is(err, ErrPresets) {
			t.Fatalf("%s: err = %v, want ErrPresets", name, err)
		}
	}
}

// ジョイスティックの繰り返しは、範囲の中の値なら保存でき、省略すれば画面の既定の値になる。
func TestJoystickRepeatWithinRangeIsKept(t *testing.T) {
	for name, settings := range map[string]InterfaceSettings{
		"omitted":  {},
		"slowest":  {JoystickRepeatDelayMilliseconds: 1000, JoystickVerticalRepeatsPerSecond: 2, JoystickHorizontalRepeatsPerSecond: 2},
		"quickest": {JoystickRepeatDelayMilliseconds: 150, JoystickVerticalRepeatsPerSecond: 30, JoystickHorizontalRepeatsPerSecond: 30},
	} {
		if err := validateInterfaceSettings(&settings); err != nil {
			t.Fatalf("%s: err = %v, want it kept", name, err)
		}
	}
}

func TestAListWithASecondStandardADuplicateOrTooManyPresetsIsRefused(t *testing.T) {
	service, _ := newTerminalService(t)
	stored, _, _ := service.metadata.Load()
	phone := SettingsPreset{ID: "phone", Name: "スマホ"}
	tooMany := slices.Clone(stored.Presets)
	for index := range MaxPresets {
		tooMany = append(tooMany, SettingsPreset{ID: fmt.Sprintf("desk-%d", index), Name: "PC"})
	}

	for name, presets := range map[string][]SettingsPreset{
		"second standard": append(slices.Clone(stored.Presets), stored.Presets[0]),
		"same id twice":   append(slices.Clone(stored.Presets), phone, phone),
		"too many":        tooMany,
	} {
		if _, err := service.SetPresets(stored.Presets, presets); !errors.Is(err, ErrPresets) {
			t.Fatalf("%s: err = %v, want ErrPresets", name, err)
		}
	}
}

func TestPresetsThisBuildCannotReadAreDroppedAndTheStandardStaysFirst(t *testing.T) {
	phone := SettingsPreset{ID: "phone", Name: "スマホ"}
	metadata := Metadata{Presets: []SettingsPreset{
		phone,
		{ID: DefaultPresetID, Name: "名前のある標準"},
		{ID: "not an id", Name: "PC"},
		{ID: "phone", Name: "同じ ID"},
	}}

	withoutUnreadablePresets(&metadata)

	want := []SettingsPreset{{ID: DefaultPresetID}, phone}
	if !reflect.DeepEqual(metadata.Presets, want) {
		t.Fatalf("presets = %+v, want %+v", metadata.Presets, want)
	}
}

func TestANewOrChangedSettingsPresetNameWithABidirectionalControlIsRefused(t *testing.T) {
	service, _ := newTerminalService(t)
	stored, _, _ := service.metadata.Load()
	withPhone := append(slices.Clone(stored.Presets), SettingsPreset{ID: "phone", Name: "スマホ"})
	if _, err := service.SetPresets(stored.Presets, withPhone); err != nil {
		t.Fatal(err)
	}

	added := append(slices.Clone(withPhone), SettingsPreset{ID: "night", Name: nameWithBidirectionalControl})
	if _, err := service.SetPresets(withPhone, added); !errors.Is(err, ErrPresets) {
		t.Errorf("a new preset with the name was saved: %v", err)
	}
	renamed := slices.Clone(withPhone)
	renamed[1].Name = nameWithBidirectionalControl
	if _, err := service.SetPresets(withPhone, renamed); !errors.Is(err, ErrPresets) {
		t.Errorf("a preset renamed to the name was saved: %v", err)
	}
}

// 入口で断る前に保存した名前のプリセットは、読むときに捨てず、名前を変えない保存も断らない。
func TestASettingsPresetNameSavedWithABidirectionalControlIsKeptUntilItIsRenamed(t *testing.T) {
	service, _ := newTerminalService(t)
	night := SettingsPreset{ID: "night", Name: nameWithBidirectionalControl}
	_, err := service.changeMetadata("test.stored", func(metadata *Metadata) error {
		metadata.Presets = append(metadata.Presets, night)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	read, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	if len(read.Presets) != 2 || read.Presets[1].Name != nameWithBidirectionalControl {
		t.Fatalf("read presets = %+v, want the stored one kept", read.Presets)
	}
	besideAnother := append(slices.Clone(read.Presets), SettingsPreset{ID: "phone", Name: "スマホ"})
	if _, err := service.SetPresets(read.Presets, besideAnother); err != nil {
		t.Fatalf("saving another preset beside the stored name: %v", err)
	}
	// 中身だけの保存（SetPreset）は名前を変えられないので、保存してある名前のまま通る。
	edited := besideAnother[1]
	edited.Terminal = &EmbeddedTerminal{FontSize: 12}
	if _, err := service.SetPreset(besideAnother[1], edited); err != nil {
		t.Fatalf("editing the preset under the stored name: %v", err)
	}
	besideAnother[1] = edited
	renamed := slices.Clone(besideAnother)
	renamed[1].Name = "港\u202e夜"
	if _, err := service.SetPresets(besideAnother, renamed); !errors.Is(err, ErrPresets) {
		t.Fatalf("the stored name was changed to another name with a control: %v", err)
	}
	renamed[1].Name = "夜"
	if _, err := service.SetPresets(besideAnother, renamed); err != nil {
		t.Fatalf("renaming the stored name: %v", err)
	}
}
