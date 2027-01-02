package application

import "errors"

// TerminalPalette は、ユーザーが作ったターミナルの配色である。設定のプリセットと接続先の見た目は、用意した配色の
// 名前と同じ欄（TerminalAppearance.Palette）に、この ID を書いて選ぶ。色はどれも #rrggbb（小文字）。
type TerminalPalette struct {
	ID     string                `json:"id"`
	Name   string                `json:"name"`
	Colors TerminalPaletteColors `json:"colors"`
}

// TerminalPaletteColors は、配色の地・字・カーソル・選択範囲の色と、ANSI の 16 色である。
type TerminalPaletteColors struct {
	Background    string `json:"background"`
	Foreground    string `json:"foreground"`
	Cursor        string `json:"cursor"`
	Selection     string `json:"selection"`
	Black         string `json:"black"`
	Red           string `json:"red"`
	Green         string `json:"green"`
	Yellow        string `json:"yellow"`
	Blue          string `json:"blue"`
	Magenta       string `json:"magenta"`
	Cyan          string `json:"cyan"`
	White         string `json:"white"`
	BrightBlack   string `json:"brightBlack"`
	BrightRed     string `json:"brightRed"`
	BrightGreen   string `json:"brightGreen"`
	BrightYellow  string `json:"brightYellow"`
	BrightBlue    string `json:"brightBlue"`
	BrightMagenta string `json:"brightMagenta"`
	BrightCyan    string `json:"brightCyan"`
	BrightWhite   string `json:"brightWhite"`
}

const (
	// maxTerminalPalettes は、作れる配色の数の上限である。用意した配色（13）を大きく超える数でも、設定の画面の
	// 選択肢に並べて選べる数にする。
	maxTerminalPalettes = 32
	// maxTerminalPaletteNameLength は、配色の名前の文字数の上限である。ほかのプリセットの名前と同じにする。
	maxTerminalPaletteNameLength = 80
)

var ErrTerminalPalettes = errors.New("invalid terminal palettes")
var ErrTerminalPalettesConflict = errors.New("terminal palettes changed; reload before saving")

var terminalPaletteRules = presetLibraryRules[TerminalPalette]{
	limit:    maxTerminalPalettes,
	id:       func(p TerminalPalette) string { return p.ID },
	name:     func(p TerminalPalette) string { return p.Name },
	valid:    validTerminalPalette,
	readable: func(p TerminalPalette) TerminalPalette { return p },
}

// validTerminalPalette は、p が名前を持ち、20 の色をどれも #rrggbb で持つかを返す。
func validTerminalPalette(p TerminalPalette) bool {
	if !validPresetLibraryEntry(p.ID, p.Name, maxTerminalPaletteNameLength) {
		return false
	}
	c := p.Colors
	for _, color := range []string{
		c.Background, c.Foreground, c.Cursor, c.Selection,
		c.Black, c.Red, c.Green, c.Yellow, c.Blue, c.Magenta, c.Cyan, c.White,
		c.BrightBlack, c.BrightRed, c.BrightGreen, c.BrightYellow, c.BrightBlue, c.BrightMagenta, c.BrightCyan, c.BrightWhite,
	} {
		if !accentColorPattern.MatchString(color) {
			return false
		}
	}
	return true
}

func validateTerminalPalettes(palettes []TerminalPalette) error {
	if !validPresetLibrary(palettes, terminalPaletteRules) {
		return ErrTerminalPalettes
	}
	return nil
}

// withoutUnreadableTerminalPalettes は、決まりに合わない配色を落とす。
func withoutUnreadableTerminalPalettes(metadata *Metadata) {
	metadata.TerminalPalettes = readablePresetLibrary(metadata.TerminalPalettes, terminalPaletteRules)
}

// SetTerminalPalettes は、画面が読んだときの一覧（base）が今も保存されているときだけ、配色の一覧を置き換える。
func (s *Service) SetTerminalPalettes(base, palettes []TerminalPalette) (SaveResult, error) {
	if err := validateTerminalPalettes(palettes); err != nil {
		return SaveResult{}, err
	}
	return replacePresetLibrary(s, presetLibraryReplacement[TerminalPalette]{
		operation: "terminal.palettes", base: base, presets: palettes,
		library: func(stored *Metadata) *[]TerminalPalette { return &stored.TerminalPalettes },
		rules:   terminalPaletteRules, invalid: ErrTerminalPalettes, conflict: ErrTerminalPalettesConflict,
	})
}
