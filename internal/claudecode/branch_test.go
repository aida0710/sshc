package claudecode_test

import (
	"strings"
	"testing"
)

// linked は、記録の行 line に、親の行の番号 parent を足す。parent が "" なら、会話の最初の行（親が null）にする。
func linked(line string, parent string) string {
	parentValue := "null"
	if parent != "" {
		parentValue = `"` + parent + `"`
	}
	return strings.Replace(line, "{", `{"parentUuid":`+parentValue+",", 1)
}

// said は、会話の項目を「種類: 文」の並びにする。
func said(t *testing.T, lines ...string) string {
	t.Helper()
	var entries []string
	for _, entry := range readConversation(t, lines...).Entries {
		entries = append(entries, string(entry.Kind)+": "+entry.Text)
	}
	return strings.Join(entries, "\n")
}

func reply(t *testing.T, id string, text string) string {
	return assistantLine(t, id, map[string]any{"type": "text", "text": text})
}

// turnEnd は、Claude Code がターンの終わりに書く行である。会話には出ない。
func turnEnd(id string) string {
	return `{"type":"system","subtype":"turn_duration","uuid":"` + id + `"}`
}

func TestTurnsGoneBackOverWithRewindAreNotShown(t *testing.T) {
	// /rewind で u2 の前に戻ると、次の発言は u2 と同じ親（ターンの終わり e1）から続く。u2 からあとの行は記録に残る。
	got := said(t,
		linked(userLine(t, "u1", "並び順を直して"), ""),
		linked(reply(t, "a1", "直しました。"), "u1"),
		linked(turnEnd("e1"), "a1"),
		linked(userLine(t, "u2", "全部消して"), "e1"),
		linked(reply(t, "a2", "消しました。"), "u2"),
		linked(turnEnd("e2"), "a2"),
		linked(userLine(t, "u3", "テストを足して"), "e1"),
		linked(reply(t, "a3", "足しました。"), "u3"),
	)
	want := "prompt: 並び順を直して\nreply: 直しました。\nprompt: テストを足して\nreply: 足しました。"
	if got != want {
		t.Fatalf("entries =\n%s\nwant\n%s", got, want)
	}
}

func TestPromptCancelledBeforeAnyReplyGivesWayToTheOneSentAgain(t *testing.T) {
	// 返事の前に Esc で取り消すと、Claude Code は発言を入力欄に戻す。打ち直した発言は、取り消した発言と同じ親から続く。
	got := said(t,
		linked(userLine(t, "u1", "並び順を直して"), ""),
		linked(reply(t, "a1", "直しました。"), "u1"),
		linked(userLine(t, "u2", "てすと"), "a1"),
		linked(userLine(t, "u3", "テストも足して"), "a1"),
	)
	want := "prompt: 並び順を直して\nreply: 直しました。\nprompt: テストも足して"
	if got != want {
		t.Fatalf("entries =\n%s\nwant\n%s", got, want)
	}
}

func TestRewindToBeforeTheFirstPromptLeavesOnlyTheNewConversation(t *testing.T) {
	got := said(t,
		linked(userLine(t, "u1", "並び順を直して"), ""),
		linked(reply(t, "a1", "直しました。"), "u1"),
		linked(userLine(t, "u2", "テストを足して"), ""),
	)
	if got != "prompt: テストを足して" {
		t.Fatalf("entries =\n%s", got)
	}
}

func TestRewindFollowedFirstByASlashCommandIsStillSeen(t *testing.T) {
	// 戻ったあと最初にスラッシュコマンドを打つと、コマンドの行が戻った先から続き、次の発言はコマンドの行から続く。
	command := `{"type":"system","subtype":"local_command","uuid":"c1","content":"<command-name>/context</command-name>"}`
	output := `{"type":"system","subtype":"local_command","uuid":"c2","content":"<local-command-stdout>4%</local-command-stdout>"}`
	got := said(t,
		linked(userLine(t, "u1", "並び順を直して"), ""),
		linked(reply(t, "a1", "直しました。"), "u1"),
		linked(userLine(t, "u2", "全部消して"), "a1"),
		linked(reply(t, "a2", "消しました。"), "u2"),
		linked(command, "a1"),
		linked(output, "c1"),
		linked(userLine(t, "u3", "テストを足して"), "c2"),
	)
	want := "prompt: 並び順を直して\nreply: 直しました。\nprompt: テストを足して"
	if got != want {
		t.Fatalf("entries =\n%s\nwant\n%s", got, want)
	}
}

func TestReplyToATaskNotificationOnAnotherChainStays(t *testing.T) {
	// バックグラウンドのタスクの知らせのターンは、Claude Code が別のつながりに書くことがある。次の発言がその前の
	// ターンの終わりから続いても、知らせへの返事はユーザーが捨てたものではない。
	got := said(t,
		linked(userLine(t, "u1", "監視して"), ""),
		linked(reply(t, "a1", "監視を付けました。"), "u1"),
		linked(turnEnd("e1"), "a1"),
		linked(userLine(t, "n1", "<task-notification>done</task-notification>"), "e1"),
		linked(reply(t, "n2", "監視の値は普段どおりです。"), "n1"),
		linked(userLine(t, "u2", "止めて"), "e1"),
	)
	want := "prompt: 監視して\nreply: 監視を付けました。\nreply: 監視の値は普段どおりです。\nprompt: 止めて"
	if got != want {
		t.Fatalf("entries =\n%s\nwant\n%s", got, want)
	}
}

func TestPromptAfterALineThatCouldNotBeReadIsNotTakenForAFork(t *testing.T) {
	// 読めなかった行が直前の行だったかもしれないので、親が分からないあいだは枝分かれと見なさない。
	got := said(t,
		linked(userLine(t, "u1", "並び順を直して"), ""),
		linked(reply(t, "a1", "直しました。"), "u1"),
		linked(userLine(t, "u2", "テストも"), "a1"),
		`not json`,
		linked(userLine(t, "u3", "足して"), "a1"),
	)
	want := "prompt: 並び順を直して\nreply: 直しました。\nprompt: テストも\nprompt: 足して"
	if got != want {
		t.Fatalf("entries =\n%s\nwant\n%s", got, want)
	}
}
