package validate_test

import (
	"testing"

	"sshc/internal/validate"
)

func TestOnlyCharactersThatReorderTheirNeighboursAreBidirectionalControls(t *testing.T) {
	for _, name := range []string{"ops\u202edunlin", "\u2067mirage\u2069", "pelican\u200f"} {
		if !validate.HasBidirectionalControl(name) {
			t.Errorf("HasBidirectionalControl(%q) = false, want true", name)
		}
	}
	// 最後の2つは、ゼロ幅接合子（U+200D）でつないだ絵文字と、右から左へ書くヘブライ文字の名前である。
	for _, name := range []string{"", "dunlin", "学習", "\U0001F469\u200d\U0001F4BB", "\u05e9\u05dc\u05d5\u05dd"} {
		if validate.HasBidirectionalControl(name) {
			t.Errorf("HasBidirectionalControl(%q) = true, want false", name)
		}
	}
}
