package application

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"sshc/internal/platform"
	"sshc/internal/storage"
	"sshc/internal/terminal"
)

func newTerminalService(t *testing.T) (*Service, *storage.Workspace) {
	t.Helper()
	workspace := newTestWorkspace(t)
	return NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader)), workspace
}

// setStandardTerminal は、標準のプリセットのターミナルの設定を置き換える。
func setStandardTerminal(t *testing.T, service *Service, settings EmbeddedTerminal) error {
	t.Helper()
	return editStandardPreset(t, service, func(preset *SettingsPreset) { preset.Terminal = storedSection(settings) })
}

// setGlobalTerminal は、全体の設定のうちターミナルのものを置き換える。
func setGlobalTerminal(t *testing.T, service *Service, settings GlobalTerminalSettings) error {
	t.Helper()
	stored, _, err := service.metadata.Load()
	if err != nil {
		t.Fatal(err)
	}
	base := globalSettingsOf(stored)
	next := base
	next.Terminal = storedSection(settings)
	_, err = service.SetGlobalSettings(base, next)
	return err
}

func TestTheStartDirectoryDefaultsToTheHome(t *testing.T) {
	service, workspace := newTerminalService(t)

	if got := service.TerminalStartDirectory(); got != workspace.Home() {
		t.Fatalf("start directory = %q, want the home %q", got, workspace.Home())
	}
}

func TestTheStartDirectoryKeepsTheTildeAndResolvesItWhenRead(t *testing.T) {
	service, workspace := newTerminalService(t)
	work := filepath.Join(workspace.Home(), "work")
	if err := os.Mkdir(work, 0o700); err != nil {
		t.Fatal(err)
	}

	if err := setStandardTerminal(t, service, EmbeddedTerminal{StartDirectory: "~/work"}); err != nil {
		t.Fatal(err)
	}

	if stored := service.terminalPresetSettings().StartDirectory; stored != "~/work" {
		t.Fatalf("stored = %q, want the tilde kept", stored)
	}
	if got := service.TerminalStartDirectory(); got != work {
		t.Fatalf("start directory = %q, want %q", got, work)
	}
}

func TestTheStartDirectoryIsRefusedWhenItCannotBeUsed(t *testing.T) {
	service, workspace := newTerminalService(t)
	file := filepath.Join(workspace.Home(), "notes.txt")
	if err := os.WriteFile(file, []byte("x"), 0o600); err != nil {
		t.Fatal(err)
	}

	for _, test := range []struct {
		name  string
		given string
		want  error
	}{
		{name: "relative", given: "work", want: platform.ErrDirectoryRelative},
		{name: "another user", given: "~someone", want: platform.ErrDirectoryUser},
		{name: "missing", given: "~/nowhere", want: ErrStartDirectoryMissing},
		{name: "a file", given: file, want: ErrStartDirectoryNotADirectory},
	} {
		t.Run(test.name, func(t *testing.T) {
			if err := setStandardTerminal(t, service, EmbeddedTerminal{StartDirectory: test.given}); !errors.Is(err, test.want) {
				t.Fatalf("error = %v, want %v", err, test.want)
			}
			if got := service.TerminalStartDirectory(); got != workspace.Home() {
				t.Fatalf("the refusal changed the start directory to %q", got)
			}
		})
	}
}

func TestSavingDoesNotWriteSettingsNobodyChose(t *testing.T) {
	service, workspace := newTerminalService(t)

	for round := 0; round < 2; round++ {
		if err := setStandardTerminal(t, service, EmbeddedTerminal{StartDirectory: "~"}); err != nil {
			t.Fatal(err)
		}
	}

	contents, err := os.ReadFile(filepath.Join(workspace.Root(), "sshc", MetadataFileName))
	if err != nil {
		t.Fatal(err)
	}
	for _, unwanted := range []string{"maxSessions", "scrollbackBytes", "appearance"} {
		if strings.Contains(string(contents), unwanted) {
			t.Fatalf("saving the start directory wrote %q into metadata:\n%s", unwanted, contents)
		}
	}
}

func TestTheLimitsRoundTripAndCanBeCleared(t *testing.T) {
	service, _ := newTerminalService(t)

	if err := setStandardTerminal(t, service, EmbeddedTerminal{MaxSessions: 4, ScrollbackBytes: 32768}); err != nil {
		t.Fatal(err)
	}
	if limits := service.TerminalLimits(); limits.MaxSessions != 4 || limits.Scrollback != 32768 {
		t.Fatalf("limits = %#v, want the stored numbers to reach the terminal", limits)
	}

	if err := setStandardTerminal(t, service, EmbeddedTerminal{}); err != nil {
		t.Fatal(err)
	}
	if limits := service.TerminalLimits(); limits != terminal.DefaultLimits() {
		t.Fatalf("limits after clearing = %#v", limits)
	}
}

func TestTerminalChoicesRoundTripThroughThePreset(t *testing.T) {
	service, _ := newTerminalService(t)
	off := false
	want := EmbeddedTerminal{
		CopyOnSelect:           &off,
		RightClickPaste:        &off,
		BrowserScrollbackLines: 12000,
		RetainedTerminals:      20,
		WebGL:                  &off,
		JISYenBackslash:        true,
		ComposerEnterSends:     true,
		Ligatures:              true,
		StatusLine:             &off,
		CommandMarks:           &off,
		StickyCommand:          &off,
		CommandScrollbarMarks:  &off,
		RunningCommandTitle:    &off,
		PreferGeneratedTitle:   &off,
		RestartPrograms:        &off,
		TerminalIdentity:       "ghostty",
		LocalShellProfile:      "fish",
		Appearance: &TerminalAppearance{
			Palette: "dracula", LightPalette: "github-light", FontFamily: "Cascadia Code, Noto Sans Mono CJK JP", CursorStyle: "bar", CursorBlink: &off, CursorInactiveStyle: "none", CursorWidth: 2,
			CursorColor: "#ffcc00", SelectionBackground: "#264f78", SelectionForeground: "#ffffff",
			FontWeight: 300, FontWeightBold: 600, BoldInBrightColors: &off, MinimumContrastRatio: 4.5,
			LineHeight: 1.2, LetterSpacing: 1, Padding: 16, BackgroundFit: "tile", BackgroundPosition: "top-left",
		},
		Scrollbar:            &off,
		SmoothScroll:         true,
		InactivePaneOpacity:  70,
		WordSeparators:       " ()[]",
		ScrollSensitivity:    2.5,
		ScrollOnInput:        &off,
		MacOptionIsMeta:      true,
		AltClickMovesCursor:  &off,
		ConversationFontSize: 18,
		ConversationWidth:    "wide",
		ConversationFont:     "terminal",
		ConversationSpacing:  "relaxed",
	}
	if err := setStandardTerminal(t, service, want); err != nil {
		t.Fatal(err)
	}

	if got := service.terminalPresetSettings(); !sameSettings(got, want) {
		t.Fatalf("settings = %#v, want %#v", got, want)
	}
	if got := service.TerminalLocalShellProfile(); got != "fish" {
		t.Fatalf("local shell profile = %q, want fish", got)
	}
	if got := service.TerminalIdentity(); got != "ghostty" {
		t.Fatalf("terminal identity = %q, want ghostty", got)
	}
	if service.TerminalRunningCommandTitle() {
		t.Fatal("the running command stays in the title after the preset turned it off")
	}
	if service.TerminalPreferGeneratedTitle() {
		t.Fatal("the generated title still goes before the shell's after the preset turned it off")
	}
	if service.TerminalRestartPrograms() {
		t.Fatal("reopening still offers to start Claude Code again after the preset turned it off")
	}
}

func TestReopeningOffersToStartClaudeCodeAgainUntilThePresetSaysOtherwise(t *testing.T) {
	service, _ := newTerminalService(t)
	if !service.TerminalRestartPrograms() {
		t.Fatal("a preset that says nothing does not offer to start Claude Code again")
	}
}

func TestRunningCommandIsInTheTitleUntilThePresetSaysOtherwise(t *testing.T) {
	service, _ := newTerminalService(t)
	if !service.TerminalRunningCommandTitle() {
		t.Fatal("a preset that says nothing keeps the running command out of the title")
	}
	if !service.TerminalPreferGeneratedTitle() {
		t.Fatal("a preset that says nothing puts the shell's title before the generated one")
	}
}

func TestTheLimitsAreRefusedOutsideTheirRange(t *testing.T) {
	service, _ := newTerminalService(t)
	tint := 500
	tooShortToUndo, tooLongToUndo := 5, 301

	for name, settings := range map[string]EmbeddedTerminal{
		"too many sessions":          {MaxSessions: 9999},
		"negative sessions":          {MaxSessions: -1},
		"scrollback too small":       {ScrollbackBytes: 1},
		"scrollback too large":       {ScrollbackBytes: 99 << 20},
		"browser lines too small":    {BrowserScrollbackLines: 999},
		"browser lines too large":    {BrowserScrollbackLines: 100001},
		"no terminal kept":           {RetainedTerminals: -1},
		"too many terminals kept":    {RetainedTerminals: 100},
		"invalid shell profile":      {LocalShellProfile: "../../bin/sh"},
		"unknown conversation view":  {ConversationView: "floating"},
		"conversationTint":           {ConversationTint: &tint},
		"undo time too short":        {UndoCloseSeconds: &tooShortToUndo},
		"undo time too long":         {UndoCloseSeconds: &tooLongToUndo},
		"chat font size too small":   {ConversationFontSize: 9},
		"chat font size too large":   {ConversationFontSize: 25},
		"unknown chat width":         {ConversationWidth: "huge"},
		"unknown chat font":          {ConversationFont: "serif"},
		"unknown chat spacing":       {ConversationSpacing: "airy"},
		"unknown program background": {ProgramBackground: "sometimes"},
		"unknown terminal identity":  {TerminalIdentity: "screen"},
		"backgroundTint":             {Appearance: &TerminalAppearance{BackgroundTint: &tint}},
		"background colour by name":  {Appearance: &TerminalAppearance{BackgroundColor: "navy"}},
		"chat colour in capitals":    {ConversationBackgroundColor: "#1F2A44"},
		"chat image name too long":   {ConversationBackgroundImage: strings.Repeat("i", 129)},
		"palette":                    {Appearance: &TerminalAppearance{Palette: strings.Repeat("p", 65)}},
		"unknown cursor style":       {Appearance: &TerminalAppearance{CursorStyle: "beam"}},
		"unknown inactive cursor":    {Appearance: &TerminalAppearance{CursorInactiveStyle: "hollow"}},
		"cursor wider than a cell":   {Appearance: &TerminalAppearance{CursorWidth: 9}},
		"cursor colour by name":      {Appearance: &TerminalAppearance{CursorColor: "red"}},
		"selection colour by name":   {Appearance: &TerminalAppearance{SelectionForeground: "white"}},
		"font weight between steps":  {Appearance: &TerminalAppearance{FontWeight: 450}},
		"bold weight too heavy":      {Appearance: &TerminalAppearance{FontWeightBold: 1000}},
		"contrast below one":         {Appearance: &TerminalAppearance{MinimumContrastRatio: 0.5}},
		"contrast above 21":          {Appearance: &TerminalAppearance{MinimumContrastRatio: 22}},
		"too many word separators":   {WordSeparators: strings.Repeat("-", 65)},
		"wheel too slow":             {ScrollSensitivity: 0.05},
		"wheel too fast":             {ScrollSensitivity: 11},
		"lines closer than text":     {Appearance: &TerminalAppearance{LineHeight: 0.8}},
		"lines too far apart":        {Appearance: &TerminalAppearance{LineHeight: 2.5}},
		"letters overlap":            {Appearance: &TerminalAppearance{LetterSpacing: -1}},
		"letters too far apart":      {Appearance: &TerminalAppearance{LetterSpacing: 9}},
		"padding without the marks":  {Appearance: &TerminalAppearance{Padding: 2}},
		"padding too wide":           {Appearance: &TerminalAppearance{Padding: 33}},
		"unknown background fit":     {Appearance: &TerminalAppearance{BackgroundFit: "zoom"}},
		"unknown background corner":  {Appearance: &TerminalAppearance{BackgroundPosition: "middle"}},
		"inactive pane too faint":    {InactivePaneOpacity: 30},
		"inactive pane over 100":     {InactivePaneOpacity: 101},
		"font list with a quote":     {Appearance: &TerminalAppearance{FontFamily: `"Fira Code"`}},
		"font list ending a rule":    {Appearance: &TerminalAppearance{FontFamily: "Fira Code; color: red"}},
		"font list with empty name":  {Appearance: &TerminalAppearance{FontFamily: "Fira Code,,Consolas"}},
		"font list too long":         {Appearance: &TerminalAppearance{FontFamily: strings.Repeat("a", 257)}},
		"light palette too long":     {Appearance: &TerminalAppearance{LightPalette: strings.Repeat("p", 65)}},
	} {
		t.Run(name, func(t *testing.T) {
			if err := setStandardTerminal(t, service, settings); !errors.Is(err, ErrMetadataTerminal) {
				t.Fatalf("error = %v, want ErrMetadataTerminal", err)
			}
			if got := service.terminalPresetSettings(); !sameSettings(got, EmbeddedTerminal{}) {
				t.Fatalf("the refusal wrote %#v", got)
			}
		})
	}
}

func TestAStartDirectoryThatDisappearedFallsBackToTheHome(t *testing.T) {
	service, workspace := newTerminalService(t)
	work := filepath.Join(workspace.Home(), "work")
	if err := os.Mkdir(work, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := setStandardTerminal(t, service, EmbeddedTerminal{StartDirectory: "~/work"}); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(work); err != nil {
		t.Fatal(err)
	}

	if got := service.TerminalStartDirectory(); got != workspace.Home() {
		t.Fatalf("start directory = %q, want the home %q", got, workspace.Home())
	}
}

func TestAnUnchangedMissingStartDirectoryDoesNotBlockOtherTerminalSettings(t *testing.T) {
	service, workspace := newTerminalService(t)
	work := filepath.Join(workspace.Home(), "work")
	if err := os.Mkdir(work, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := setStandardTerminal(t, service, EmbeddedTerminal{StartDirectory: "~/work"}); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(work); err != nil {
		t.Fatal(err)
	}

	if err := setStandardTerminal(t, service, EmbeddedTerminal{StartDirectory: "~/work", FontSize: 16}); err != nil {
		t.Fatalf("saving an unrelated setting with the unchanged directory = %v", err)
	}
	if got := service.terminalPresetSettings(); got.StartDirectory != "~/work" || got.FontSize != 16 {
		t.Fatalf("settings = %#v", got)
	}
}

func TestClearingTheStartDirectoryReturnsToTheHome(t *testing.T) {
	service, workspace := newTerminalService(t)
	if err := setStandardTerminal(t, service, EmbeddedTerminal{StartDirectory: "~"}); err != nil {
		t.Fatal(err)
	}

	if err := setStandardTerminal(t, service, EmbeddedTerminal{}); err != nil {
		t.Fatal(err)
	}

	if stored := service.terminalPresetSettings().StartDirectory; stored != "" {
		t.Fatalf("stored = %q, want it cleared", stored)
	}
	if got := service.TerminalStartDirectory(); got != workspace.Home() {
		t.Fatalf("start directory = %q, want the home", got)
	}
}

func TestClosedSessionsCanBeBroughtBackForThirtySecondsUntilThePresetSaysOtherwise(t *testing.T) {
	service, _ := newTerminalService(t)
	if got := service.UndoTime(); got != terminal.DefaultUndoCloseTime {
		t.Fatalf("undo time with nothing set = %v, want %v", got, terminal.DefaultUndoCloseTime)
	}
	for _, example := range []struct {
		seconds int
		want    time.Duration
	}{
		{seconds: 0, want: 0},
		{seconds: 10, want: 10 * time.Second},
		{seconds: 300, want: 5 * time.Minute},
	} {
		if err := setStandardTerminal(t, service, EmbeddedTerminal{UndoCloseSeconds: &example.seconds}); err != nil {
			t.Fatalf("%d seconds: %v", example.seconds, err)
		}
		if got := service.UndoTime(); got != example.want {
			t.Errorf("%d seconds: undo time = %v, want %v", example.seconds, got, example.want)
		}
	}
}

func TestChoosingNoReconnectSurvivesTheRoundTrip(t *testing.T) {
	service, _ := newTerminalService(t)
	never := 0

	if err := setGlobalTerminal(t, service, GlobalTerminalSettings{Reconnect: &never}); err != nil {
		t.Fatal(err)
	}

	if attempts := service.TerminalReconnects(); attempts != 0 {
		t.Fatalf("TerminalReconnects = %d, want 0 (繋ぎ直さないという選択が、書かれていない状態として読まれた)", attempts)
	}
}

func TestAnUnsetReconnectFallsBackToTheDefault(t *testing.T) {
	service, _ := newTerminalService(t)
	if attempts := service.TerminalReconnects(); attempts != terminal.MaxReconnects {
		t.Fatalf("TerminalReconnects = %d, want %d", attempts, terminal.MaxReconnects)
	}

	tooMany := 99
	if err := setGlobalTerminal(t, service, GlobalTerminalSettings{Reconnect: &tooMany}); !errors.Is(err, ErrMetadataTerminal) {
		t.Fatalf("reconnect 99 = %v, want ErrMetadataTerminal", err)
	}
	if attempts := service.TerminalReconnects(); attempts != terminal.MaxReconnects {
		t.Fatalf("after a refused write = %d, want %d", attempts, terminal.MaxReconnects)
	}
}

func TestTheConnectionLogLevelIsRefusedOutsideItsRange(t *testing.T) {
	service, _ := newTerminalService(t)

	if err := setGlobalTerminal(t, service, GlobalTerminalSettings{Verbosity: 9}); !errors.Is(err, ErrMetadataTerminal) {
		t.Fatalf("verbosity 9 = %v, want ErrMetadataTerminal", err)
	}
	if err := setGlobalTerminal(t, service, GlobalTerminalSettings{Verbosity: 2}); err != nil {
		t.Fatal(err)
	}
	if got := service.TerminalVerbosity(); got != 2 {
		t.Fatalf("verbosity = %d, want 2", got)
	}
}
