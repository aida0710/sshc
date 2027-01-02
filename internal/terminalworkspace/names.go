package terminalworkspace

import (
	"slices"
	"strings"
)

// builtInDisplayNames は、名前の無い組み込みのワークスペースを画面が出す名前で、英語、日本語の順に並べる
// （web/src/i18n/messages の en.ts と ja.ts の workspace.defaultName と workspace.agentsName）。
var builtInDisplayNames = map[string][]string{
	DefaultID: {"Main", "メイン"},
	AgentsID:  {"Agents", "エージェント"},
}

// BuiltInDisplayNames は、名前の無い組み込みのワークスペース id を画面が出す名前を、英語、日本語の順で返す。
// 組み込みのものでなければ空である。
func BuiltInDisplayNames(id string) []string { return builtInDisplayNames[id] }

// changedName は、workspaces の index 番目の名前を entered に変えたあとの名前を返す。今の名前のままなら確かめない。
// 確かめると、今は付けられない名前（ほかと同じ名前、双方向制御文字のある名前）を前に保存したワークスペースで、名前を
// 変えずに確定しただけで断る。
func changedName(workspaces []Workspace, index int, entered string) (string, error) {
	current := workspaces[index]
	if strings.TrimSpace(entered) == current.Name {
		return current.Name, nil
	}
	name, err := normalizeEnteredName(entered, current.BuiltIn())
	if err != nil {
		return "", err
	}
	if nameTaken(workspaces, name, current.ID) {
		return "", ErrNameExists
	}
	return name, nil
}

// nameTaken は、ownID のほかのワークスペースが name と同じ名前かを返す。グループの名前と同じく、大文字と小文字の
// 違いは区別しない。画面（web/src/rules/duplicateNames.ts）も同じ決まりで比べる。
//
// 組み込みの名前は、画面の言語を切り替えると表示されるので、どの言語のものも使われていると見なす。名前を変えた
// 組み込みのものも、いつでも元の名前に戻せるので、同じに扱う。name が空なら、組み込みの名前に戻すことを表すので、
// 重複としない。
func nameTaken(workspaces []Workspace, name, ownID string) bool {
	if name == "" {
		return false
	}
	isName := func(taken string) bool { return strings.EqualFold(taken, name) }
	return slices.ContainsFunc(workspaces, func(other Workspace) bool {
		return other.ID != ownID && (isName(other.Name) || slices.ContainsFunc(BuiltInDisplayNames(other.ID), isName))
	})
}
