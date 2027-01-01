package claudecode

import (
	"encoding/json"
	"strings"
)

// maximumModifierBytes は、modifierLines が返す大きさの上限である。Linux のパスの長さの上限に合わせ、ふつうの場所は
// 切らずに入れる。
const maximumModifierBytes = 4 << 10

// modifierSwitches は、真にすると、道具の動作が変わる項目の名前である（Bash をサンドボックスの外で実行する、Edit で
// 同じ文字をすべて置き換える）。
var modifierSwitches = []string{"dangerouslyDisableSandbox", "replace_all"}

// defaultEditMode は、NotebookEdit の edit_mode を書かないときの動作（セルの書き換え）である。
const defaultEditMode = "replace"

// modifierTargets は、Summary のほかに、何に対する呼び出しかを言う項目の名前である（NotebookEdit のセル、Grep で探す
// 場所）。
var modifierTargets = []string{"cell_id", "path"}

// modifierLines は、Summary にも書く中身にも入らないが、呼び出しが何に対して何をするかを変える入力を、
// 「項目: 値」の行にして返す。無ければ ""。summarized は Summary にした値で、同じ値は繰り返さない。
//
// 画面の許可のカードは、コマンドの後ろに続く行を、項目の名前で見分けて別の枠に出す。項目を足すときは、
// web/src/conversation/toolCallModifiers.ts にも足す。
func modifierLines(input map[string]json.RawMessage, summarized string) string {
	var lines []string
	for _, key := range modifierSwitches {
		if switchedOn(input[key]) {
			lines = append(lines, key+": true")
		}
	}
	if mode := stringInput(input, "edit_mode"); mode != "" && mode != defaultEditMode {
		lines = append(lines, "edit_mode: "+mode)
	}
	for _, key := range modifierTargets {
		if value := stringInput(input, key); value != "" && value != summarized {
			lines = append(lines, key+": "+value)
		}
	}
	return bounded(strings.Join(lines, "\n"), maximumModifierBytes)
}

// switchedOn は、真偽値の項目が真かを返す。文字で書いた "true" も真とする。許可を決めるのに要る項目なので、見落とす
// より、余分に出すほうがよい。
func switchedOn(value json.RawMessage) bool {
	return strings.Trim(string(value), `"`) == "true"
}

// joinParagraphs は、空でない2つの文を、1行あけて並べる。
func joinParagraphs(first string, second string) string {
	if first == "" || second == "" {
		return first + second
	}
	return first + "\n\n" + second
}

// modifierDiffLines は、modifiers を、差分の前に置く行にする。差分として描いても色が付かないよう、変わらない行の形
// （" " で始まる）にし、差分との間を1行あける。
func modifierDiffLines(modifiers string) string {
	if modifiers == "" {
		return ""
	}
	return " " + strings.ReplaceAll(modifiers, "\n", "\n ") + "\n \n"
}
