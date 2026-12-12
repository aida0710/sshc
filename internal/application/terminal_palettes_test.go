package application

import (
	"errors"
	"reflect"
	"strings"
	"testing"
)

func testTerminalPalette() TerminalPalette {
	return TerminalPalette{
		ID:   "harbor",
		Name: "港",
		Colors: TerminalPaletteColors{
			Background: "#101418", Foreground: "#d8dee9", Cursor: "#ffcc00", Selection: "#2e3440",
			Black: "#3b4252", Red: "#bf616a", Green: "#a3be8c", Yellow: "#ebcb8b",
			Blue: "#81a1c1", Magenta: "#b48ead", Cyan: "#88c0d0", White: "#e5e9f0",
			BrightBlack: "#4c566a", BrightRed: "#d08770", BrightGreen: "#b5d19c", BrightYellow: "#f0d399",
			BrightBlue: "#8fbcbb", BrightMagenta: "#c895bf", BrightCyan: "#93ccdc", BrightWhite: "#eceff4",
		},
	}
}

func TestTerminalPalettesPreserveOtherSettingsAndRejectStaleWrites(t *testing.T) {
	s, _ := newTerminalService(t)
	if err := setStandardTerminal(t, s, EmbeddedTerminal{FontSize: 18}); err != nil {
		t.Fatal(err)
	}
	first := []TerminalPalette{testTerminalPalette()}
	if _, err := s.SetTerminalPalettes(nil, first); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SetTerminalPalettes(nil, nil); !errors.Is(err, ErrTerminalPalettesConflict) {
		t.Fatalf("stale delete: %v", err)
	}
	stored, _, err := s.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	if stored.Presets[0].Terminal.FontSize != 18 || !reflect.DeepEqual(stored.TerminalPalettes, first) {
		t.Fatal("settings lost")
	}
	if _, err := s.SetTerminalPalettes(first, nil); err != nil {
		t.Fatal(err)
	}
}

func TestTerminalPalettesRejectPalettesThatBreakTheRules(t *testing.T) {
	for name, change := range map[string]func(*TerminalPalette){
		"a colour by name":       func(p *TerminalPalette) { p.Colors.Red = "red" },
		"a colour in capitals":   func(p *TerminalPalette) { p.Colors.Background = "#1F2A44" },
		"a missing colour":       func(p *TerminalPalette) { p.Colors.BrightWhite = "" },
		"a colour with alpha":    func(p *TerminalPalette) { p.Colors.Selection = "#2e344080" },
		"the default id":         func(p *TerminalPalette) { p.ID = "default" },
		"a blank name":           func(p *TerminalPalette) { p.Name = " " },
		"a name across lines":    func(p *TerminalPalette) { p.Name = "港\n夜" },
		"a name over 80 letters": func(p *TerminalPalette) { p.Name = strings.Repeat("港", 81) },
	} {
		p := testTerminalPalette()
		change(&p)
		if !errors.Is(validateTerminalPalettes([]TerminalPalette{p}), ErrTerminalPalettes) {
			t.Errorf("%s was accepted", name)
		}
	}
	twice := []TerminalPalette{testTerminalPalette(), testTerminalPalette()}
	if !errors.Is(validateTerminalPalettes(twice), ErrTerminalPalettes) {
		t.Error("the same id twice was accepted")
	}
}

// 決まりに合わない配色は、読むときに落とし、ほかの配色は残す。
func TestABrokenTerminalPaletteIsDroppedAndTheOthersKept(t *testing.T) {
	broken := testTerminalPalette()
	broken.ID = "broken"
	broken.Colors.Red = "red"
	metadata := NewMetadata()
	metadata.TerminalPalettes = []TerminalPalette{broken, testTerminalPalette()}
	withoutUnreadableTerminalPalettes(&metadata)
	if !reflect.DeepEqual(metadata.TerminalPalettes, []TerminalPalette{testTerminalPalette()}) {
		t.Fatalf("palettes = %#v", metadata.TerminalPalettes)
	}
}
