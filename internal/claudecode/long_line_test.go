package claudecode_test

import (
	"strings"
	"testing"

	"sshc/internal/claudecode"
)

// promptWithPicture は、imageBytes の画像を付けた発言の行である。
func promptWithPicture(t *testing.T, id string, imageBytes int) string {
	return userLine(t, id, []map[string]any{{"type": "text", "text": "この画面を直して"}, imageBlock("image/png", make([]byte, imageBytes))})
}

// shownLines は、発言と返事の項目の元になった行の番号を、並んでいる順につないだものである。発言と返事の項目の番号は、
// 行の番号か、その後ろに「/」とブロックの番号を付けたものなので、行の番号だけを取り出す。
func shownLines(entries []claudecode.Entry) string {
	var lines []string
	for _, entry := range entries {
		line, _, _ := strings.Cut(entry.ID, "/")
		lines = append(lines, line)
	}
	return strings.Join(lines, " ")
}

// readToTheStart は、newest に、それより前の部分を、記録の先頭に届くまで読み足した項目を返す。
func readToTheStart(t *testing.T, transcript claudecode.Transcript, newest claudecode.Conversation) []claudecode.Entry {
	t.Helper()
	entries := newest.Entries
	for part := newest; part.Earlier; {
		before := part.Start
		var err error
		if part, err = transcript.ReadEarlier(before); err != nil {
			t.Fatalf("ReadEarlier(%d) = %v", before, err)
		}
		if part.Earlier && part.Start >= before {
			t.Fatalf("ReadEarlier(%d) starts at %d, so reading further back never gets past it", before, part.Start)
		}
		entries = append(part.Entries, entries...)
	}
	return entries
}

func TestLineLongerThanOneReadHidesNeitherTheConversationNorWhatCameBeforeIt(t *testing.T) {
	// base64 にすると、行は約 5.3 MiB と約 9.3 MiB になる。どちらも1度に読む 4 MiB を超える。長いほうは、1行として
	// 読む 8 MiB も超えるので、項目にはならない。
	pictured := promptWithPicture(t, "pictured", 4<<20)
	skipped := promptWithPicture(t, "skipped", 7<<20)
	prompt, answer, next := userLine(t, "u1", "並び順を直して"), reply(t, "a1", "直しました。"), reply(t, "a2", "この画面も直しました。")
	for _, c := range []struct {
		name  string
		lines []string
		// newest は記録の終わりの部分に出る行、whole は先頭まで読み足したあとに出る行である。
		newest, whole string
	}{
		{"at the end", []string{prompt, answer, pictured}, "u1 a1 pictured", "u1 a1 pictured"},
		{"before a line that is not part of the conversation", []string{prompt, answer, pictured, turnEnd("s1")}, "u1 a1 pictured", "u1 a1 pictured"},
		{"before a reply", []string{prompt, answer, pictured, next}, "a2", "u1 a1 pictured a2"},
		{"at the start", []string{pictured, next}, "a2", "pictured a2"},
		{"skipped at the end", []string{prompt, answer, skipped}, "u1 a1", "u1 a1"},
		{"skipped before a reply", []string{prompt, answer, skipped, next}, "a2", "u1 a1 a2"},
		{"skipped at the start", []string{skipped, next}, "a2", "a2"},
		{"skipped and nothing else", []string{skipped}, "", ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, writeClaudeCode(t, 4242, c.lines...), claudecode.RunningProcess{ID: 4242})
			if err != nil {
				t.Fatal(err)
			}
			newest, err := transcript.ReadConversation()
			if err != nil {
				t.Fatal(err)
			}
			if got := shownLines(newest.Entries); got != c.newest {
				t.Fatalf("newest entries = %q, want %q", got, c.newest)
			}
			if got := shownLines(readToTheStart(t, transcript, newest)); got != c.whole {
				t.Fatalf("entries read to the start = %q, want %q", got, c.whole)
			}
		})
	}
}

func TestResultLongerThanOneReadStaysWithItsToolCall(t *testing.T) {
	// 道具の結果の行は、それだけでは項目にならない。呼び出しの行まで広げて読み、結果の画像を呼び出しに付ける。
	conversation := readConversation(t,
		assistantLine(t, "a1", map[string]any{"type": "tool_use", "id": "toolu_1", "name": "Read", "input": map[string]any{"file_path": "/work/pelican/shot.png"}}),
		userLine(t, "u1", []map[string]any{{"type": "tool_result", "tool_use_id": "toolu_1", "content": []map[string]any{imageBlock("image/png", make([]byte, 4<<20))}}}),
	)
	if len(conversation.Entries) != 1 || conversation.Entries[0].Tool == nil {
		t.Fatalf("entries = %+v, want one tool call", conversation.Entries)
	}
	if call := conversation.Entries[0]; call.Tool.State != claudecode.ToolFinished || len(call.Images) != 1 {
		t.Fatalf("call = %q with %d images, want finished with 1", call.Tool.State, len(call.Images))
	}
}

func TestLongLineOfARemoteTranscriptIsReadOnce(t *testing.T) {
	prompt, pictured := userLine(t, "u1", "deploy dunlin"), promptWithPicture(t, "pictured", 4<<20)
	remote := newPelican(t, prompt, pictured)
	conversation := findConversation(t, claudecode.NewRemoteFinder(remote))
	if got := shownLines(conversation.Entries); got != "u1 pictured" {
		t.Fatalf("entries = %q", got)
	}
	// 記録のほかに読むのは、/proc とセッションの記録の小さいファイルだけである。
	const otherFilesBytes = 4 << 10
	if read, transcript := remote.read.Load(), int64(len(prompt)+len(pictured)+2); read > transcript+otherFilesBytes {
		t.Fatalf("read %d bytes for a transcript of %d", read, transcript)
	}
}
