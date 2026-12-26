package terminal

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"unicode"
	"unicode/utf8"
)

// ErrUnknownKey は、名前のキーが無いか、そのキーに付けられない修飾であることを表す。
var ErrUnknownKey = errors.New("the terminal key is not known")

// MaxKeys は、1 度に送れるキーの数の上限である。画面の一覧を端から端まで動かせる数にする。
const MaxKeys = 64

// keyModifiers は、キーと一緒に押さえる修飾である。
type keyModifiers struct{ ctrl, alt, shift bool }

// parameter は xterm の修飾の番号である。1 に、Shift なら 1、Alt なら 2、Ctrl なら 4 を足す。
func (held keyModifiers) parameter() int {
	number := 1
	if held.shift {
		number++
	}
	if held.alt {
		number += 2
	}
	if held.ctrl {
		number += 4
	}
	return number
}

// letterKey は、英字で終わるキーである。cursor のものは、プログラムが DECCKM を有効にすると SS3 で送る。
type letterKey struct {
	letter string
	cursor bool
}

// 名前と送る列は、画面のキーバー（web/src/keybar/keySequences.ts）と同じにする。両方のテストが
// testdata/key-sequences.json の同じ例で確かめる。
var (
	letterKeys = map[string]letterKey{
		"ArrowUp": {"A", true}, "ArrowDown": {"B", true}, "ArrowRight": {"C", true}, "ArrowLeft": {"D", true},
		"Home": {"H", true}, "End": {"F", true},
		"F1": {"P", false}, "F2": {"Q", false}, "F3": {"R", false}, "F4": {"S", false},
	}
	tildeKeys = map[string]int{
		"Insert": 2, "Delete": 3, "PageUp": 5, "PageDown": 6,
		"F5": 15, "F6": 17, "F7": 18, "F8": 19, "F9": 20, "F10": 21, "F11": 23, "F12": 24,
	}
)

// characterKeys は、文字を 1 つ送るキーのうち、名前で呼ぶものである（typedKey）。
var characterKeys = []string{"Escape", "Enter", "Tab", "Space", "Backspace"}

// KeyNames は、修飾の付かない、名前のあるキーを返す。1 文字のキーは含まない。
func KeyNames() []string {
	letters, tildes := slices.Sorted(maps.Keys(letterKeys)), slices.Sorted(maps.Keys(tildeKeys))
	return slices.Concat(characterKeys, letters, tildes)
}

// KeyInput は、keys を順に押すと送る列を返す。キーの名前は KeyboardEvent.key に合わせたもの（Escape、Enter、
// ArrowUp、F1 など）か、Space か、1 文字で、前に Ctrl+、Alt+、Shift+ を付けられる。applicationCursorKeys は、
// プログラムが DECCKM を有効にしているか（vim、less）である。
func KeyInput(keys []string, applicationCursorKeys bool) (string, error) {
	var input strings.Builder
	for _, key := range keys {
		sequence, known := keySequence(key, applicationCursorKeys)
		if !known {
			return "", fmt.Errorf("%w: %q", ErrUnknownKey, key)
		}
		input.WriteString(sequence)
	}
	return input.String(), nil
}

func keySequence(key string, applicationCursorKeys bool) (string, bool) {
	name, held := splitModifiers(key)
	if letter, found := letterKeys[name]; found {
		switch {
		case held != keyModifiers{}:
			return fmt.Sprintf("\x1b[1;%d%s", held.parameter(), letter.letter), true
		case letter.cursor && !applicationCursorKeys:
			return "\x1b[" + letter.letter, true
		}
		return "\x1bO" + letter.letter, true
	}
	if number, found := tildeKeys[name]; found {
		if held != (keyModifiers{}) {
			return fmt.Sprintf("\x1b[%d;%d~", number, held.parameter()), true
		}
		return fmt.Sprintf("\x1b[%d~", number), true
	}
	sequence, known := typedKey(name, held)
	if held.alt {
		sequence = "\x1b" + sequence
	}
	return sequence, known
}

// splitModifiers は、名前の前の Ctrl+、Alt+、Shift+ を外す。最後の 1 文字は残すので、「Ctrl++」は Ctrl と + になる。
func splitModifiers(key string) (name string, held keyModifiers) {
	for {
		modifier, rest, found := strings.Cut(key, "+")
		if !found || rest == "" {
			return key, held
		}
		switch modifier {
		case "Ctrl":
			held.ctrl = true
		case "Alt":
			held.alt = true
		case "Shift":
			held.shift = true
		default:
			return key, held
		}
		key = rest
	}
}

// typedKey は、文字を 1 つ送るキーの列を返す。Alt は呼び出し側が付ける。
func typedKey(name string, held keyModifiers) (string, bool) {
	switch name {
	case "Escape":
		return "\x1b", !held.ctrl && !held.shift
	case "Enter":
		return "\r", !held.ctrl && !held.shift
	case "Tab":
		if held.shift {
			return "\x1b[Z", !held.ctrl
		}
		return "\t", !held.ctrl
	case "Backspace":
		// Ctrl+Backspace は、多くのターミナルと同じく BS を送る。シェルが Backspace と見分けられる。
		if held.ctrl {
			return "\b", !held.shift
		}
		return "\x7f", !held.shift
	case "Space":
		name = " "
	}
	character, size := utf8.DecodeRuneInString(name)
	if size == 0 || size != len(name) || character == utf8.RuneError || !unicode.IsPrint(character) {
		return "", false
	}
	if held.ctrl {
		return controlCharacter(character)
	}
	if held.shift {
		return string(unicode.ToUpper(character)), true
	}
	return name, true
}

// controlCharacter は、Ctrl と character で送る制御文字を返す。ASCII の @ から _ までの列と、その英小文字、空白にある。
func controlCharacter(character rune) (string, bool) {
	character = unicode.ToUpper(character)
	if character == ' ' {
		return "\x00", true
	}
	if character < '@' || character > '_' {
		return "", false
	}
	return string(character - '@'), true
}
