package validate

import "regexp"

// presetIDPattern は、設定・ショートカット・キーバーのプリセットの ID の形である。
var presetIDPattern = regexp.MustCompile(`^[a-zA-Z0-9-]{1,64}$`)

// PresetID は、id がプリセットの ID の形かを報告する。
func PresetID(id string) bool {
	return presetIDPattern.MatchString(id)
}
