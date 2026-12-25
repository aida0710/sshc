package claudecode_test

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"sshc/internal/claudecode"
)

const sessionID = "0f0e0d0c-1111-2222-3333-444455556666"

// writeClaudeCode は、番号 processID の Claude Code が、行 lines の会話を書いている設定のフォルダを作る。
func writeClaudeCode(t *testing.T, processID int, lines ...string) string {
	t.Helper()
	directory := t.TempDir()
	writeFile(t, filepath.Join(directory, "sessions", "4242.json"), `{"pid":`+jsonOf(t, processID)+`,"sessionId":"`+sessionID+`","cwd":"/work/pelican"}`)
	writeFile(t, filepath.Join(directory, "projects", "-work-pelican", sessionID+".jsonl"), strings.Join(lines, "\n")+"\n")
	return directory
}

func writeFile(t *testing.T, path string, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o600); err != nil {
		t.Fatal(err)
	}
}

func jsonOf(t *testing.T, value any) string {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func userLine(t *testing.T, id string, content any) string {
	return `{"type":"user","uuid":"` + id + `","message":{"role":"user","content":` + jsonOf(t, content) + `}}`
}

func assistantLine(t *testing.T, id string, blocks ...map[string]any) string {
	return `{"type":"assistant","uuid":"` + id + `","message":{"role":"assistant","content":` + jsonOf(t, blocks) + `}}`
}

func readConversation(t *testing.T, lines ...string) claudecode.Conversation {
	t.Helper()
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, writeClaudeCode(t, 4242, lines...), claudecode.RunningProcess{ID: 4242})
	if err != nil {
		t.Fatalf("FindTranscript() = %v", err)
	}
	conversation, err := transcript.ReadConversation()
	if err != nil {
		t.Fatalf("ReadConversation() = %v", err)
	}
	return conversation
}

func TestConversationHasWhatThePersonAndClaudeSaidInOrder(t *testing.T) {
	conversation := readConversation(t,
		userLine(t, "u1", "並び順を直して"),
		assistantLine(t, "a1", map[string]any{"type": "thinking", "thinking": "考える"}, map[string]any{"type": "text", "text": "確認します。"}),
		userLine(t, "u2", []map[string]any{{"type": "text", "text": "テストも足して"}}),
	)
	var said []string
	for _, entry := range conversation.Entries {
		said = append(said, string(entry.Kind)+": "+entry.Text)
	}
	want := []string{"prompt: 並び順を直して", "reply: 確認します。", "prompt: テストも足して"}
	if strings.Join(said, "\n") != strings.Join(want, "\n") {
		t.Fatalf("entries = %q, want %q", said, want)
	}
}

func TestAPIErrorIsToldApartFromWhatClaudeSaid(t *testing.T) {
	// Claude Code は、API のエラーを Claude の発言の行に書き、印を付ける（2.1.357 で確認）。
	conversation := readConversation(t,
		assistantLine(t, "a1", map[string]any{"type": "text", "text": "API Error の扱いを直します。"}),
		`{"type":"assistant","uuid":"a2","isApiErrorMessage":true,"error":"billing_error","message":{"role":"assistant","model":"<synthetic>","content":[{"type":"text","text":"Credit balance is too low"}]}}`,
	)
	if len(conversation.Entries) != 2 {
		t.Fatalf("entries = %+v", conversation.Entries)
	}
	if said := conversation.Entries[0]; said.APIError {
		t.Errorf("what Claude said is marked as an API error: %+v", said)
	}
	if failed := conversation.Entries[1]; !failed.APIError || failed.Kind != claudecode.EntryReply || failed.Text != "Credit balance is too low" {
		t.Errorf("the API error = %+v", failed)
	}
}

func TestToolCallCarriesItsResultOnceTheResultIsWritten(t *testing.T) {
	call := assistantLine(t, "a1", map[string]any{"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": map[string]any{"command": "make test", "description": "テストを実行"}})

	waiting := readConversation(t, call)
	if tool := waiting.Entries[0].Tool; tool.Name != "Bash" || tool.Summary != "make test" || tool.State != claudecode.ToolPending {
		t.Fatalf("tool before its result = %+v", tool)
	}

	finished := readConversation(t, call, userLine(t, "u1", []map[string]any{{"type": "tool_result", "tool_use_id": "toolu_1", "content": "FAIL\n", "is_error": true}}))
	if len(finished.Entries) != 1 {
		t.Fatalf("a result became its own entry: %+v", finished.Entries)
	}
	if tool := finished.Entries[0].Tool; tool.Output != "FAIL" || tool.State != claudecode.ToolErrored {
		t.Fatalf("tool after its result = %+v", tool)
	}
}

func TestEditIsShownAsTheLinesItRemovesAndAdds(t *testing.T) {
	conversation := readConversation(t, assistantLine(t, "a1", map[string]any{"type": "tool_use", "id": "toolu_1", "name": "Edit", "input": map[string]any{
		"file_path":  "/work/pelican/order.go",
		"old_string": "func compare() int {\n\treturn byName()\n}",
		"new_string": "func compare() int {\n\treturn byKind()\n}",
	}}))
	tool := conversation.Entries[0].Tool
	want := " func compare() int {\n-\treturn byName()\n+\treturn byKind()\n }"
	if tool.Summary != "/work/pelican/order.go" || tool.DetailKind != claudecode.DetailDiff || tool.Detail != want {
		t.Fatalf("edit = %+v, want detail %q", tool, want)
	}
}

func TestWhatClaudeCodeInsertedItselfIsNotPartOfTheConversation(t *testing.T) {
	conversation := readConversation(t,
		userLine(t, "u1", "<task-notification>done</task-notification>"),
		`{"type":"user","uuid":"u2","isMeta":true,"message":{"content":"Caveat"}}`,
		`{"type":"assistant","uuid":"a1","isSidechain":true,"message":{"content":[{"type":"text","text":"補助のエージェント"}]}}`,
		`{"type":"file-history-snapshot"}`,
		`not json`,
		userLine(t, "u3", "続けて"),
		// ユーザーが貼った HTML は、ユーザーの発言である。
		userLine(t, "u4", "<div>これを直して</div>"),
	)
	if len(conversation.Entries) != 2 || conversation.Entries[0].Text != "続けて" || conversation.Entries[1].Text != "<div>これを直して</div>" {
		t.Fatalf("entries = %+v", conversation.Entries)
	}
}

func TestStoppingTheWorkLeavesAMarkWhereItWasStopped(t *testing.T) {
	conversation := readConversation(t,
		userLine(t, "u1", "並び順を直して"),
		assistantLine(t, "a1", map[string]any{"type": "text", "text": "直します"}),
		userLine(t, "u2", []map[string]any{{"type": "text", "text": "[Request interrupted by user]"}}),
		userLine(t, "u3", "テストから書いて"),
		assistantLine(t, "a2", map[string]any{"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": map[string]any{"command": "make test"}}),
		userLine(t, "u4", []map[string]any{{"type": "tool_result", "tool_use_id": "toolu_1", "is_error": true, "content": "The user doesn't want to proceed with this tool use."}}),
		userLine(t, "u5", []map[string]any{{"type": "text", "text": "[Request interrupted by user for tool use]"}}),
	)
	var said []string
	for _, entry := range conversation.Entries {
		said = append(said, string(entry.Kind)+":"+entry.Text)
	}
	want := "prompt:並び順を直して|reply:直します|prompt:[Request interrupted by user]|prompt:テストから書いて|tool:|prompt:[Request interrupted by user for tool use]"
	if got := strings.Join(said, "|"); got != want {
		t.Fatalf("entries = %s, want %s", got, want)
	}
}

func TestLongConversationKeepsItsNewestEntries(t *testing.T) {
	long := strings.Repeat("あ", 20_000)
	var lines []string
	for index := range 40 {
		lines = append(lines, userLine(t, "u"+strconv.Itoa(index), long+strconv.Itoa(index)))
	}
	conversation := readConversation(t, lines...)
	if !conversation.Earlier || len(conversation.Entries) == 0 || len(conversation.Entries) >= 40 {
		t.Fatalf("entries = %d, earlier = %v; want the newest part of 40 long entries", len(conversation.Entries), conversation.Earlier)
	}
	if last := conversation.Entries[len(conversation.Entries)-1].Text; !strings.HasSuffix(last, "39") {
		t.Fatalf("the last entry is not the newest: …%s", last[len(last)-8:])
	}
}

func TestEntryWithoutAnIdentifierStillHasOneTheScreenCanTell(t *testing.T) {
	conversation := readConversation(t,
		`{"type":"user","message":{"content":"one"}}`,
		`{"type":"user","message":{"content":"two"}}`,
		`{"type":"assistant","uuid":"a1","message":{"content":[{"type":"tool_use","name":"Bash","input":{"command":"ls"}}]}}`,
	)
	if len(conversation.Entries) != 2 || conversation.Entries[0].ID == "" || conversation.Entries[0].ID == conversation.Entries[1].ID {
		t.Fatalf("entries = %+v", conversation.Entries)
	}
}

func TestRevisionChangesWhenTheTranscriptGrows(t *testing.T) {
	directory := writeClaudeCode(t, 4242, userLine(t, "u1", "one"))
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, directory, claudecode.RunningProcess{ID: 4242})
	if err != nil {
		t.Fatal(err)
	}
	read, err := transcript.ReadConversation()
	if err != nil {
		t.Fatal(err)
	}
	if same, err := transcript.Revision(); err != nil || same != read.Revision {
		t.Fatalf("Revision() = %q, %v; the conversation read said %q", same, err, read.Revision)
	}
	file, err := os.OpenFile(filepath.Join(directory, "projects", "-work-pelican", sessionID+".jsonl"), os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.WriteString(userLine(t, "u2", "two") + "\n"); err != nil {
		t.Fatal(err)
	}
	file.Close()
	if grown, err := transcript.Revision(); err != nil || grown == read.Revision {
		t.Fatalf("Revision() after another line = %q, %v; before it was %q", grown, err, read.Revision)
	}
}

func TestProcessThatIsNotTheRecordedClaudeCodeHasNoTranscript(t *testing.T) {
	// sessions/4242.json は、終わった Claude Code が残したもので、番号 4242 はいま別のプロセスである。
	directory := writeClaudeCode(t, 9000, userLine(t, "u1", "one"))
	for _, processID := range []int{4242, 5000} {
		if _, err := claudecode.FindTranscript(claudecode.LocalFiles{}, directory, claudecode.RunningProcess{ID: processID}); !errors.Is(err, claudecode.ErrNoTranscript) {
			t.Fatalf("FindTranscript(%d) = %v, want ErrNoTranscript", processID, err)
		}
	}
}

func TestRecordLeftByAKilledClaudeCodeIsNotReadForANewProcessWithTheSameNumber(t *testing.T) {
	// 強制終了された Claude Code は sessions/4242.json を消さない。番号 4242 が別のプロセスに使い回されても、
	// 開始の値（procStart）が違うので見分けられる。
	directory := t.TempDir()
	writeFile(t, filepath.Join(directory, "sessions", "4242.json"), `{"pid":4242,"sessionId":"`+sessionID+`","procStart":"1000"}`)
	writeFile(t, filepath.Join(directory, "projects", "-work-pelican", sessionID+".jsonl"), userLine(t, "u1", "one")+"\n")
	if _, err := claudecode.FindTranscript(claudecode.LocalFiles{}, directory, claudecode.RunningProcess{ID: 4242, StartMark: "2000"}); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("FindTranscript() for a process that started later = %v, want ErrNoTranscript", err)
	}
	if _, err := claudecode.FindTranscript(claudecode.LocalFiles{}, directory, claudecode.RunningProcess{ID: 4242, StartMark: "1000"}); err != nil {
		t.Fatalf("FindTranscript() for the process that wrote the record = %v", err)
	}
}

func TestQueuedPromptsAreTheOnesSentAndNotYetTaken(t *testing.T) {
	queued := func(operation string, content string) string {
		return `{"type":"queue-operation","operation":"` + operation + `","content":` + jsonOf(t, content) + `}`
	}
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queued("enqueue", "テストも足して"),
		`{"type":"queue-operation","operation":"dequeue"}`,
		queued("enqueue", "ドキュメントも"),
		queued("enqueue", "<task-notification>done</task-notification>"),
		queued("enqueue", "最後にpushして"),
		queued("enqueue", "やっぱりこれは無し"),
		queued("remove", "やっぱりこれは無し"),
	)
	if got := strings.Join(conversation.Queued, "|"); got != "ドキュメントも|最後にpushして" {
		t.Fatalf("queued = %q", got)
	}
}

// secondOfTestDay は、テストの記録に書く時刻である。その日の seconds 秒目を指す。
func secondOfTestDay(seconds int) time.Time {
	return time.Date(2026, 1, 1, 0, 0, seconds, 0, time.UTC)
}

// queueLine は、順番待ちの発言の出し入れの行を作る。second は、行を書いた時刻（その日の何秒目か）である。
func queueLine(second int, operation string, content string) string {
	return `{"type":"queue-operation","operation":"` + operation + `","timestamp":"` + secondOfTestDay(second).Format(time.RFC3339Nano) +
		`","content":` + strconv.Quote(content) + `}`
}

// takenPromptLine は、Claude Code が順番待ちから取り出した発言の行を作る。sentSecond は、ユーザーが送った時刻である。
func takenPromptLine(sentSecond int, text string) string {
	return `{"type":"user","uuid":"taken-` + strconv.Itoa(sentSecond) + `","promptSource":"queued","sentAtMs":` +
		strconv.FormatInt(secondOfTestDay(sentSecond).UnixMilli(), 10) + `,"message":{"role":"user","content":` + strconv.Quote(text) + `}}`
}

func TestPromptLeftQueuedByAnEndedClaudeCodeDoesNotKeepLaterPromptsQueued(t *testing.T) {
	// Claude Code は順番待ちを記録に残したまま終わることがある。再開したあとの取り出しは、残った発言ではなく、
	// 新しく送った発言を取る。
	lines := []string{
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", "もっと調べて"),
		// ここで Claude Code が終わり、再開したあとに同じ文を送り直した。
		queueLine(100, "enqueue", "もっと調べて"),
		queueLine(100, "dequeue", ""),
		takenPromptLine(100, "もっと調べて"),
	}
	if got := readConversation(t, lines...).Queued; len(got) != 0 {
		t.Fatalf("queued after the resent prompt was taken = %q, want none", got)
	}
	lines = append(lines,
		queueLine(200, "enqueue", "進めて"),
		queueLine(200, "dequeue", ""),
		takenPromptLine(200, "進めて"),
	)
	if got := readConversation(t, lines...).Queued; len(got) != 0 {
		t.Fatalf("queued after the next prompt was taken = %q, want none", got)
	}
}

func TestPromptsSentAfterTheTakenOneStayQueued(t *testing.T) {
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", "テストも足して"),
		queueLine(20, "enqueue", "ドキュメントも"),
		queueLine(30, "dequeue", ""),
		takenPromptLine(10, "テストも足して"),
	)
	if got := strings.Join(conversation.Queued, "|"); got != "ドキュメントも" {
		t.Fatalf("queued = %q", got)
	}
}

func TestPromptTypedWhileNothingRunsDropsWhatAnEndedClaudeCodeLeftQueued(t *testing.T) {
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", "もっと調べて"),
		`{"type":"user","uuid":"u2","promptSource":"typed","message":{"role":"user","content":"つづけて"}}`,
	)
	if len(conversation.Queued) != 0 {
		t.Fatalf("queued = %q, want none", conversation.Queued)
	}
}

func TestNoticeInsertedByClaudeCodeDoesNotDropPromptsQueuedBeforeIt(t *testing.T) {
	// 終わったタスクの知らせの行も送った時刻を持つが、ユーザーの発言より先に取られることがある。
	notice := "<task-notification>done</task-notification>"
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", "テストも足して"),
		queueLine(20, "enqueue", notice),
		`{"type":"user","uuid":"u2","promptSource":"system","sentAtMs":`+strconv.FormatInt(secondOfTestDay(20).UnixMilli(), 10)+
			`,"message":{"role":"user","content":`+strconv.Quote(notice)+`}}`,
	)
	if got := strings.Join(conversation.Queued, "|"); got != "テストも足して" {
		t.Fatalf("queued = %q", got)
	}
}

// takenNoticeLine は、Claude Code が順番待ちから取り出した、自分で差し込んだ発言（定期実行など）の行を作る。
func takenNoticeLine(sentSecond int, text string) string {
	return `{"type":"user","uuid":"notice-` + strconv.Itoa(sentSecond) + `","isMeta":true,"promptSource":"system","sentAtMs":` +
		strconv.FormatInt(secondOfTestDay(sentSecond).UnixMilli(), 10) + `,"message":{"role":"user","content":` + strconv.Quote(text) + `}}`
}

func TestPromptQueuedBeforeAScheduledPromptStaysQueuedWhenTheScheduledOneIsTakenFirst(t *testing.T) {
	// Claude Code は、順番待ちを入れた順に取るとは限らない。定期実行の発言を、先に待っていたユーザーの発言より先に取る。
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", "テストも足して"),
		queueLine(20, "enqueue", "定期の見回り"),
		queueLine(20, "dequeue", ""),
		takenNoticeLine(20, "定期の見回り"),
	)
	if got := strings.Join(conversation.Queued, "|"); got != "テストも足して" {
		t.Fatalf("queued = %q", got)
	}
}

func TestPromptTakenByAClaudeCodeThatWritesNoSentTimeLeavesTheQueueByItsText(t *testing.T) {
	// 送った時刻を書かないバージョンの記録。先頭に、終わった Claude Code の残した発言がある。
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", "残った発言"),
		queueLine(100, "enqueue", "進めて"),
		queueLine(100, "dequeue", ""),
		userLine(t, "u2", "進めて"),
	)
	if got := strings.Join(conversation.Queued, "|"); got != "残った発言" {
		t.Fatalf("queued = %q", got)
	}
}

func TestPromptReadMidTurnLeavesTheQueueEvenWhenItsRemovalIsWrittenWithOtherText(t *testing.T) {
	// 取り消しの行の文は、順番待ちに入れたときの文と同じとは限らない。作業の途中で読んだ発言の行は、順番待ちに
	// 入れた時刻を持つ。
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", "包んだ形のテストも足して"),
		queueLine(20, "enqueue", "ドキュメントも"),
		`{"type":"attachment","uuid":"a1","timestamp":"`+secondOfTestDay(10).Format(time.RFC3339Nano)+
			`","attachment":{"type":"queued_command","prompt":"テストも足して","origin":{"kind":"human"}}}`,
		queueLine(30, "remove", "テストも足して"),
	)
	if got := strings.Join(conversation.Queued, "|"); got != "ドキュメントも" {
		t.Fatalf("queued = %q", got)
	}
}

func TestMessagesFromOtherSessionsAreNotShownAsQueuedPrompts(t *testing.T) {
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", `<cross-session-message from="mirage">終わりました</cross-session-message>`),
		queueLine(20, "enqueue", `<agent-message from="dunlin">終わりました</agent-message>`),
		queueLine(30, "enqueue", "[Cross-session idle notice] mirage は待っています"),
	)
	if len(conversation.Queued) != 0 {
		t.Fatalf("queued = %q, want none", conversation.Queued)
	}
}

func TestPromptsTakenBackIntoTheInputAreNoLongerQueued(t *testing.T) {
	conversation := readConversation(t,
		userLine(t, "u1", "直して"),
		queueLine(10, "enqueue", "テストも足して"),
		queueLine(20, "enqueue", "ドキュメントも"),
		queueLine(30, "popAll", "テストも足して\nドキュメントも"),
		queueLine(40, "enqueue", "テストとドキュメントも"),
	)
	if got := strings.Join(conversation.Queued, "|"); got != "テストとドキュメントも" {
		t.Fatalf("queued = %q", got)
	}
}

func TestEarlierPartIsReadFromWhereTheNewerPartStarts(t *testing.T) {
	// 1度に読む大きさを超える記録。1行は約100 KiB。
	long := strings.Repeat("あ", 33_000)
	var lines []string
	for index := range 60 {
		lines = append(lines, userLine(t, "u"+strconv.Itoa(index), strconv.Itoa(index)+" "+long))
	}
	lines = append(lines, assistantLine(t, "a1", map[string]any{"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": map[string]any{"command": "make test"}}))
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, writeClaudeCode(t, 4242, lines...), claudecode.RunningProcess{ID: 4242})
	if err != nil {
		t.Fatal(err)
	}
	newest, err := transcript.ReadConversation()
	if err != nil || !newest.Earlier || newest.Start <= 0 {
		t.Fatalf("newest part = earlier %v, start %d, %v", newest.Earlier, newest.Start, err)
	}
	number := func(entry claudecode.Entry) string {
		text, _, _ := strings.Cut(entry.Text, " ")
		return text
	}
	// 新しい部分と前の部分をつなぐと、欠けも重なりも無く、最初の発言まで届く。
	seen := []string{}
	for part, pages := newest, 0; ; pages++ {
		numbers := []string{}
		for _, entry := range part.Entries {
			if entry.Tool == nil {
				numbers = append(numbers, number(entry))
			}
		}
		seen = append(numbers, seen...)
		if !part.Earlier {
			break
		}
		if pages > 60 {
			t.Fatal("reading earlier parts does not reach the start")
		}
		if part, err = transcript.ReadEarlier(part.Start); err != nil {
			t.Fatalf("ReadEarlier() = %v", err)
		}
	}
	want := []string{}
	for index := range 60 {
		want = append(want, strconv.Itoa(index))
	}
	if strings.Join(seen, ",") != strings.Join(want, ",") {
		t.Fatalf("prompts read = %v", seen)
	}
}

func TestToolCallInAnEarlierPartIsNotShownAsStillRunning(t *testing.T) {
	call := assistantLine(t, "a1", map[string]any{"type": "tool_use", "id": "toolu_1", "name": "Bash", "input": map[string]any{"command": "make test"}})
	result := userLine(t, "u1", []map[string]any{{"type": "tool_result", "tool_use_id": "toolu_1", "content": "ok"}})
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, writeClaudeCode(t, 4242, call, result), claudecode.RunningProcess{ID: 4242})
	if err != nil {
		t.Fatal(err)
	}
	// 呼び出しの行のすぐ後ろで切った、前の部分。結果はその後ろにある。
	earlier, err := transcript.ReadEarlier(int64(len(call) + 1))
	if err != nil || len(earlier.Entries) != 1 {
		t.Fatalf("earlier part = %+v, %v", earlier.Entries, err)
	}
	if state := earlier.Entries[0].Tool.State; state != claudecode.ToolFinished {
		t.Fatalf("state = %q, want finished", state)
	}
}

func TestQuestionsCarryTheirOptionsInTheOrderClaudeCodeShowsThem(t *testing.T) {
	ask := func(questions ...map[string]any) []claudecode.Question {
		conversation := readConversation(t, assistantLine(t, "a1", map[string]any{"type": "tool_use", "id": "toolu_1", "name": "AskUserQuestion", "input": map[string]any{"questions": questions}}))
		return conversation.Entries[0].Tool.Questions
	}
	options := []map[string]any{{"label": "ローカルだけ", "description": "…"}, {"label": "両方"}}

	questions := ask(
		map[string]any{"question": "どこまで直しますか？", "options": options},
		map[string]any{"question": "どれを直しますか？", "options": options, "multiSelect": true},
	)
	if len(questions) != 2 {
		t.Fatalf("questions = %+v", questions)
	}
	if first := questions[0]; first.Text != "どこまで直しますか？" || first.MultiSelect || strings.Join(first.Options, "|") != "ローカルだけ|両方" {
		t.Fatalf("the first question = %+v", first)
	}
	if second := questions[1]; second.Text != "どれを直しますか？" || !second.MultiSelect {
		t.Fatalf("the second question = %+v", second)
	}
	// 選択肢の無い問いが混じると、画面のボタンでは答えきれないので、問いとして出さない。
	if questions := ask(map[string]any{"question": "1つ目", "options": options}, map[string]any{"question": "2つ目"}); questions != nil {
		t.Fatalf("questions with one that has no options = %+v", questions)
	}
}

func TestPromptWithImagesLeavesOutTheMarksClaudeCodePutInItsText(t *testing.T) {
	conversation := readConversation(t, `{"type":"user","uuid":"u1","message":{"content":[`+
		`{"type":"text","text":"[Image #1] [Image #2]この二枚を比べて"},`+
		`{"type":"image","source":{"type":"base64","media_type":"image/png","data":"AA=="}},`+
		`{"type":"image","source":{"type":"base64","media_type":"image/png","data":"AA=="}}]}}`)
	if len(conversation.Entries) != 1 {
		t.Fatalf("entries = %+v", conversation.Entries)
	}
	if said := conversation.Entries[0]; said.Text != "この二枚を比べて" || len(said.Images) != 2 {
		t.Fatalf("the prompt = %q with %d images", said.Text, len(said.Images))
	}
}
