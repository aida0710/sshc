package httpserver

import (
	"encoding/json"
	"testing"

	"sshc/internal/claudecode"
)

// shownEntry は、会話の1項目を、画面が受け取る JSON にする。
func shownEntry(t *testing.T, entry claudecode.Entry) string {
	t.Helper()
	encoded, err := json.Marshal(conversationView(claudecode.Conversation{Entries: []claudecode.Entry{entry}}).Entries[0])
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func TestQuestionReachesTheScreenWithItsDescriptionsAndItsAnswer(t *testing.T) {
	question := claudecode.Question{Text: "何秒待ちますか？", Options: []string{"10秒", "30秒"}}
	entry := claudecode.Entry{ID: "q1", Kind: claudecode.EntryTool, Tool: &claudecode.ToolCall{Name: "AskUserQuestion", Questions: []claudecode.Question{question}}}
	const call = `{"id":"q1","kind":"tool","tool":{"detail":"","detailKind":"","name":"AskUserQuestion","output":"","questions":[`
	const rest = `],"state":"","summary":""}}`

	if got, want := shownEntry(t, entry), call+`{"multiSelect":false,"options":["10秒","30秒"],"text":"何秒待ちますか？"}`+rest; got != want {
		t.Errorf("a question without descriptions or an answer = %s, want %s", got, want)
	}

	question.OptionDescriptions, question.Answer = []string{"切れることがあります。", ""}, "30秒"
	entry.Tool.Questions[0] = question
	want := call + `{"answer":"30秒","multiSelect":false,"optionDescriptions":["切れることがあります。",""],"options":["10秒","30秒"],"text":"何秒待ちますか？"}` + rest
	if got := shownEntry(t, entry); got != want {
		t.Errorf("an answered question = %s, want %s", got, want)
	}
}

func TestPlanReachesTheScreen(t *testing.T) {
	entry := claudecode.Entry{ID: "p1", Kind: claudecode.EntryTool, Tool: &claudecode.ToolCall{Name: "ExitPlanMode", Plan: "# 計画"}}
	const want = `{"id":"p1","kind":"tool","tool":{"detail":"","detailKind":"","name":"ExitPlanMode","output":"","plan":"# 計画","state":"","summary":""}}`
	if got := shownEntry(t, entry); got != want {
		t.Fatalf("a call with a plan = %s, want %s", got, want)
	}
}

func TestAPIErrorReachesTheScreenWithItsMark(t *testing.T) {
	entry := claudecode.Entry{ID: "a1", Kind: claudecode.EntryReply, Text: "Credit balance is too low"}
	if got, want := shownEntry(t, entry), `{"id":"a1","kind":"reply","text":"Credit balance is too low"}`; got != want {
		t.Errorf("a reply = %s, want %s", got, want)
	}
	entry.APIError = true
	if got, want := shownEntry(t, entry), `{"apiError":true,"id":"a1","kind":"reply","text":"Credit balance is too low"}`; got != want {
		t.Errorf("an API error = %s, want %s", got, want)
	}
}
