package claudecode_test

import (
	"strings"
	"testing"

	"sshc/internal/claudecode"
)

const changedPath = "/work/pelican/order.go"

func toolLine(t *testing.T, name string, input map[string]any) string {
	t.Helper()
	return assistantLine(t, "a1", map[string]any{"type": "tool_use", "id": "toolu_1", "name": name, "input": input})
}

// resultLine は、道具の結果の行を作る。details は、Claude Code が結果に添える、道具ごとの形の結果である。
func resultLine(t *testing.T, details any) string {
	t.Helper()
	content := []map[string]any{{"type": "tool_result", "tool_use_id": "toolu_1", "content": "done"}}
	return `{"type":"user","uuid":"u1","message":{"role":"user","content":` + jsonOf(t, content) + `},"toolUseResult":` + jsonOf(t, details) + `}`
}

func onlyFileChange(t *testing.T, lines ...string) *claudecode.FileChange {
	t.Helper()
	conversation := readConversation(t, lines...)
	if len(conversation.Entries) != 1 {
		t.Fatalf("entries = %+v, want the call alone", conversation.Entries)
	}
	return conversation.Entries[0].Tool.FileChange
}

func TestCallsThatWriteAFileSayWhichFileAndHowManyLinesChange(t *testing.T) {
	tests := []struct {
		name  string
		tool  string
		input map[string]any
		want  claudecode.ChangedLines
	}{
		{"Edit は、変わらない行を数えない", "Edit", map[string]any{"file_path": changedPath, "old_string": "a\nb\nc", "new_string": "a\nB\nB2\nc"}, claudecode.ChangedLines{Added: 2, Removed: 1}},
		{"Edit で書き足すと、減る行は無い", "Edit", map[string]any{"file_path": changedPath, "old_string": "", "new_string": "a\nb\n"}, claudecode.ChangedLines{Added: 2}},
		{"MultiEdit は、すべての置き換えを足し合わせる", "MultiEdit", map[string]any{"file_path": changedPath, "edits": []map[string]any{
			{"old_string": "a", "new_string": "A"}, {"old_string": "b\nc", "new_string": "c"},
		}}, claudecode.ChangedLines{Added: 1, Removed: 2}},
		{"Write は、中身の行を足す", "Write", map[string]any{"file_path": changedPath, "content": "a\nb\nc\n"}, claudecode.ChangedLines{Added: 3}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			change := onlyFileChange(t, toolLine(t, test.tool, test.input))
			if change == nil || change.Path != changedPath || change.Lines == nil || *change.Lines != test.want {
				t.Fatalf("file change = %+v, want %+v", change, test.want)
			}
		})
	}
}

func TestLinesAreCountedBeforeALongDiffIsCutForTheScreen(t *testing.T) {
	const written = 5000
	change := onlyFileChange(t, toolLine(t, "Edit", map[string]any{"file_path": changedPath, "old_string": "x", "new_string": strings.Repeat("line of text\n", written) + "x"}))
	if change.Lines.Added != written || change.Lines.Removed != 0 {
		t.Fatalf("lines = %+v, want %d added", *change.Lines, written)
	}
}

func TestLinesAreCountedAgainFromTheDiffClaudeCodeRecords(t *testing.T) {
	replacedEverywhere := toolLine(t, "Edit", map[string]any{"file_path": changedPath, "old_string": "a", "new_string": "b", "replace_all": true})
	patch := []map[string]any{{"lines": []string{" x", "-a", "+b"}}, {"lines": []string{"-a", "+b", " y"}}}

	change := onlyFileChange(t, replacedEverywhere, resultLine(t, map[string]any{"filePath": changedPath, "structuredPatch": patch}))
	if want := (claudecode.ChangedLines{Added: 2, Removed: 2}); *change.Lines != want {
		t.Fatalf("lines = %+v, want %+v", *change.Lines, want)
	}

	// 別のファイルの差分は、この呼び出しのものではない。
	change = onlyFileChange(t, replacedEverywhere, resultLine(t, map[string]any{"filePath": "/work/pelican/other.go", "structuredPatch": patch}))
	if want := (claudecode.ChangedLines{Added: 1, Removed: 1}); *change.Lines != want {
		t.Fatalf("lines after another file's diff = %+v, want %+v", *change.Lines, want)
	}
}

func TestANewFileKeepsTheLinesOfItsContentsBecauseItsRecordedDiffIsEmpty(t *testing.T) {
	change := onlyFileChange(t,
		toolLine(t, "Write", map[string]any{"file_path": changedPath, "content": "a\nb\n"}),
		resultLine(t, map[string]any{"type": "create", "filePath": changedPath, "structuredPatch": []any{}}))
	if want := (claudecode.ChangedLines{Added: 2}); *change.Lines != want {
		t.Fatalf("lines = %+v, want %+v", *change.Lines, want)
	}
}

func TestNotebookEditSaysTheNotebookWithoutCountingItsLines(t *testing.T) {
	change := onlyFileChange(t, toolLine(t, "NotebookEdit", map[string]any{"notebook_path": "/work/pelican/trial.ipynb", "new_source": "print(1)"}))
	if change == nil || change.Path != "/work/pelican/trial.ipynb" || change.Lines != nil {
		t.Fatalf("file change = %+v, want the notebook alone", change)
	}
}

func TestCallsThatDoNotWriteAFileHaveNoFileChange(t *testing.T) {
	for name, input := range map[string]map[string]any{
		"Read":              {"file_path": changedPath},
		"Bash":              {"command": "make test"},
		"mcp__notes__write": {"file_path": changedPath, "content": "a"},
		"Edit":              {"old_string": "a", "new_string": "b"},
	} {
		if change := onlyFileChange(t, toolLine(t, name, input)); change != nil {
			t.Errorf("%s has a file change %+v", name, change)
		}
	}
}
