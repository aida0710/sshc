package claudecode

import (
	"encoding/json"
	"strings"
)

// summaryInputs は、道具の入力のうち、何に対する呼び出しかを1行で言う項目の名前である。先にあるものを使う。
// 知らない道具は、説明なしで名前だけを出す。
var summaryInputs = []string{"command", "file_path", "pattern", "query", "url", "description", "skill", "prompt"}

// describeToolCall は、道具の呼び出しを、画面に出す形にする。結果はまだ無い。
func describeToolCall(name string, rawInput json.RawMessage) ToolCall {
	var input map[string]json.RawMessage
	_ = json.Unmarshal(rawInput, &input)
	call := ToolCall{Name: boundedRunes(firstLine(name), maximumToolNameRunes), State: ToolPending, DetailKind: DetailPlain}
	for _, key := range summaryInputs {
		if value := stringInput(input, key); value != "" {
			call.Summary = firstLine(value)
			break
		}
	}
	call.Question = singleChoiceQuestion(input)
	switch {
	case hasInput(input, "old_string") && hasInput(input, "new_string"):
		call.Detail = bounded(replacementDiff(stringInput(input, "old_string"), stringInput(input, "new_string")), maximumToolTextBytes)
		call.DetailKind = DetailDiff
	case hasInput(input, "content"):
		call.Detail = bounded(stringInput(input, "content"), maximumToolTextBytes)
	case strings.Contains(stringInput(input, "command"), "\n") || len([]rune(stringInput(input, "command"))) > maximumSummaryRunes:
		// 1行に収まるコマンドは Summary がすべてを言っている。
		call.Detail = bounded(stringInput(input, "command"), maximumToolTextBytes)
	}
	return call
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
	// maximumQuestionOptions は、問いの選択肢として読む数の上限である。Claude Code は4つまでしか受け取らない。
	maximumQuestionOptions = 8
	// maximumQuestionRunes は、問いと選択肢のそれぞれの長さの上限である。
	maximumQuestionRunes = 400
)

// singleChoiceQuestion は、入力が「問いが1つで、選択肢から1つを選ぶ」形（AskUserQuestion）のとき、その問いを返す。
// 問いがいくつもあるものと、いくつも選べるものは、画面のボタンでは答えられないので nil を返す。
func singleChoiceQuestion(input map[string]json.RawMessage) *Question {
	var questions []struct {
		Question    string `json:"question"`
		MultiSelect bool   `json:"multiSelect"`
		Options     []struct {
			Label string `json:"label"`
		} `json:"options"`
	}
	if json.Unmarshal(input["questions"], &questions) != nil || len(questions) != 1 {
		return nil
	}
	asked := questions[0]
	if asked.MultiSelect || asked.Question == "" || len(asked.Options) == 0 || len(asked.Options) > maximumQuestionOptions {
		return nil
	}
	question := Question{Text: boundedRunes(asked.Question, maximumQuestionRunes)}
	for _, option := range asked.Options {
		if option.Label == "" {
			return nil
		}
		question.Options = append(question.Options, boundedRunes(option.Label, maximumQuestionRunes))
	}
	return &question
}

func boundedRunes(text string, limit int) string {
	runes := []rune(text)
	if len(runes) <= limit {
		return text
	}
	return string(runes[:limit]) + "…"
}
