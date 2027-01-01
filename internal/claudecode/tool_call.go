package claudecode

import (
	"bytes"
	"encoding/json"
	"strings"
)

// summaryInputs は、道具の入力のうち、何に対する呼び出しかを1行で言う項目の名前である。先にあるものを使う。
// 知らない道具は、説明なしで名前だけを出す。
var summaryInputs = []string{"command", "file_path", "notebook_path", "pattern", "query", "url", "path", "description", "skill", "prompt"}

// contentInputs は、道具が書く中身の項目の名前である（Write の content、NotebookEdit の new_source）。
var contentInputs = []string{"content", "new_source"}

// askUserQuestionTool は、ユーザーに選択肢から選んでもらう問いを出す道具の名前である。
const askUserQuestionTool = "AskUserQuestion"

// exitPlanModeTool は、計画を出して、進めてよいかをユーザーに聞く道具の名前である。
const exitPlanModeTool = "ExitPlanMode"

// mcpToolPrefix は、MCP のサーバーの道具の名前の始まりである（mcp__<サーバー>__<道具>）。
const mcpToolPrefix = "mcp__"

// describeToolCall は、道具の呼び出しを、画面に出す形にする。結果はまだ無い。
//
// 画面の許可のカードは、Summary と Detail（計画を進めてよいかの確認では Plan）だけで何を許可するのかを見せる。
// 呼び出しが何に対して何をするかを決める入力は、どれかに全体を入れる。
func describeToolCall(name string, rawInput json.RawMessage) ToolCall {
	var input map[string]json.RawMessage
	_ = json.Unmarshal(rawInput, &input)
	call := ToolCall{Name: boundedRunes(firstLine(name), maximumToolNameRunes), State: ToolPending, DetailKind: DetailPlain}
	summarized := firstStringInput(input, summaryInputs)
	call.Summary = firstLine(summarized)
	switch name {
	case askUserQuestionTool:
		call.Questions = askedQuestions(input)
	case exitPlanModeTool:
		// 計画は、確認が出ているあいだに、もう記録に書かれている（2.1.357 で確認）。
		call.Plan = bounded(strings.TrimSpace(stringInput(input, "plan")), maximumTextBytes)
	}
	call.FileChange = describeFileChange(name, input)
	if strings.HasPrefix(name, mcpToolPrefix) {
		// MCP の道具は、入力のどの項目が何をするのかを知らないので、入力をすべて見せる。
		call.Detail = bounded(indentedJSON(rawInput), maximumToolTextBytes)
		return call
	}
	modifiers := modifierLines(input, summarized)
	remaining := maximumToolTextBytes - len(modifiers)
	switch {
	case call.Summary != strings.TrimSpace(summarized):
		// Summary の1行に収まらない値（いくつもの行のコマンド、長い場所）は、全体を見せる。書く場所がこの形の
		// ときは、書く中身や差分より、どこに書くのかを先に見せる。画面は、Detail が Summary の行で始まるかで、この形を
		// 見分けるので（web/src/conversation/toolCallTarget.ts）、modifiers は後ろに置く。
		call.Detail = joinParagraphs(bounded(summarized, remaining), modifiers)
	case hasInput(input, "old_string") && hasInput(input, "new_string"):
		diff := replacementDiff(stringInput(input, "old_string"), stringInput(input, "new_string"))
		call.Detail = modifierDiffLines(modifiers) + bounded(diff, remaining)
		call.DetailKind = DetailDiff
	default:
		call.Detail = joinParagraphs(modifiers, bounded(firstStringInput(input, contentInputs), remaining))
	}
	return call
}

// firstStringInput は、keys のうち、入力に空でない文字として入っている最初の項目の値を返す。無ければ ""。
func firstStringInput(input map[string]json.RawMessage, keys []string) string {
	for _, key := range keys {
		if value := stringInput(input, key); value != "" {
			return value
		}
	}
	return ""
}

// indentedJSON は、道具の入力を、項目ごとの行にして返す。Claude Code が書いた項目の順のままにする。
func indentedJSON(rawInput json.RawMessage) string {
	var indented bytes.Buffer
	if json.Indent(&indented, rawInput, "", "  ") != nil {
		return ""
	}
	return indented.String()
}

func hasInput(input map[string]json.RawMessage, key string) bool {
	_, ok := input[key]
	return ok
}

func stringInput(input map[string]json.RawMessage, key string) string {
	var value string
	if json.Unmarshal(input[key], &value) != nil {
		return ""
	}
	return value
}

func firstLine(text string) string {
	line, _, _ := strings.Cut(strings.TrimSpace(text), "\n")
	return boundedRunes(line, maximumSummaryRunes)
}

// replacementDiff は、置き換える前と後の文字を、変わらない行、消す行、足す行に並べる。前後で同じ始めの行と
// 終わりの行は、変わらない行として1度だけ出す。
func replacementDiff(before string, after string) string {
	removed, added := strings.Split(before, "\n"), strings.Split(after, "\n")
	leading := 0
	for leading < len(removed) && leading < len(added) && removed[leading] == added[leading] {
		leading++
	}
	trailing := 0
	for trailing < len(removed)-leading && trailing < len(added)-leading && removed[len(removed)-1-trailing] == added[len(added)-1-trailing] {
		trailing++
	}
	var lines []string
	for _, line := range removed[:leading] {
		lines = append(lines, " "+line)
	}
	for _, line := range removed[leading : len(removed)-trailing] {
		lines = append(lines, "-"+line)
	}
	for _, line := range added[leading : len(added)-trailing] {
		lines = append(lines, "+"+line)
	}
	for _, line := range removed[len(removed)-trailing:] {
		lines = append(lines, " "+line)
	}
	return strings.Join(lines, "\n")
}

const (
	// maximumQuestions は、1回の呼び出しの問いとして読む数の上限である。Claude Code は4つまでしか受け取らない。
	maximumQuestions = 4
	// maximumQuestionOptions は、問いの選択肢として読む数の上限である。Claude Code は4つまでしか受け取らない。
	maximumQuestionOptions = 8
	// maximumQuestionRunes は、問い、選択肢、その説明、答えのそれぞれの長さの上限である。
	maximumQuestionRunes = 400
)

// askedQuestions は、入力が選択肢から選んでもらう問い（AskUserQuestion）の形のとき、その問いを返す。1つでも画面の
// ボタンで答えられない問い（選択肢が無い、多すぎる）があれば、全部をターミナルで答えてもらうので nil を返す。
func askedQuestions(input map[string]json.RawMessage) []Question {
	var asked []struct {
		Question    string `json:"question"`
		MultiSelect bool   `json:"multiSelect"`
		Options     []struct {
			Label       string `json:"label"`
			Description string `json:"description"`
		} `json:"options"`
	}
	if json.Unmarshal(input["questions"], &asked) != nil || len(asked) == 0 || len(asked) > maximumQuestions {
		return nil
	}
	questions := make([]Question, 0, len(asked))
	for _, one := range asked {
		if one.Question == "" || len(one.Options) == 0 || len(one.Options) > maximumQuestionOptions {
			return nil
		}
		question := Question{Text: boundedRunes(one.Question, maximumQuestionRunes), MultiSelect: one.MultiSelect}
		var descriptions []string
		described := false
		for _, option := range one.Options {
			if option.Label == "" {
				return nil
			}
			question.Options = append(question.Options, boundedRunes(option.Label, maximumQuestionRunes))
			descriptions = append(descriptions, boundedRunes(option.Description, maximumQuestionRunes))
			described = described || option.Description != ""
		}
		if described {
			question.OptionDescriptions = descriptions
		}
		questions = append(questions, question)
	}
	return questions
}

// fillAnswers は、問いに、道具の結果の行に書かれた答えを入れる。答えずに断ったとき、toolUseResult は文になる。
func fillAnswers(questions []Question, toolUseResult json.RawMessage) {
	var given struct {
		// Answers は、問いの文から答えを引く。
		Answers map[string]string `json:"answers"`
	}
	if len(questions) == 0 || json.Unmarshal(toolUseResult, &given) != nil {
		return
	}
	for asked, answer := range given.Answers {
		// 画面に出す問いの文は、長ければ終わりを落としてある。同じように落としてから比べる。
		shown := boundedRunes(asked, maximumQuestionRunes)
		for index := range questions {
			if questions[index].Text == shown {
				questions[index].Answer = boundedRunes(answer, maximumQuestionRunes)
			}
		}
	}
}

func boundedRunes(text string, limit int) string {
	runes := []rune(text)
	if len(runes) <= limit {
		return text
	}
	return string(runes[:limit]) + "…"
}
