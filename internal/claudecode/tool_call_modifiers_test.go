package claudecode_test

import (
	"strings"
	"testing"
)

// 許可のカードは Summary と Detail だけを見せる。動作を変える指定が無いと、サンドボックスの外での実行やセルの削除を、
// ふつうの呼び出しと見分けられないまま許可させてしまう。
func TestInputsThatChangeWhatACallDoesAreShownWithIt(t *testing.T) {
	cases := []struct {
		name   string
		tool   string
		input  map[string]any
		detail string
	}{
		{
			name:   "サンドボックスの外で実行する Bash は、そう言う",
			tool:   "Bash",
			input:  map[string]any{"command": "make deploy", "dangerouslyDisableSandbox": true},
			detail: "dangerouslyDisableSandbox: true",
		},
		{
			name:   "いくつもの行のコマンドでは、コマンドの全体の後ろで言う",
			tool:   "Bash",
			input:  map[string]any{"command": "cd /work/pelican\nmake deploy", "dangerouslyDisableSandbox": true},
			detail: "cd /work/pelican\nmake deploy\n\ndangerouslyDisableSandbox: true",
		},
		{
			name:   "ノートブックのセルの削除は、削除することと、どのセルかを言う",
			tool:   "NotebookEdit",
			input:  map[string]any{"notebook_path": "/work/pelican/report.ipynb", "cell_id": "c1", "edit_mode": "delete", "new_source": ""},
			detail: "edit_mode: delete\ncell_id: c1",
		},
		{
			name:   "ノートブックのセルの挿入は、挿入することを、中身の前で言う",
			tool:   "NotebookEdit",
			input:  map[string]any{"notebook_path": "/work/pelican/report.ipynb", "cell_id": "c1", "edit_mode": "insert", "new_source": "print(1)"},
			detail: "edit_mode: insert\ncell_id: c1\n\nprint(1)",
		},
		{
			name:   "すべて置き換える Edit は、差分の前で、変わらない行として言う",
			tool:   "Edit",
			input:  map[string]any{"file_path": "/work/pelican/order.go", "old_string": "a", "new_string": "b", "replace_all": true},
			detail: " replace_all: true\n \n-a\n+b",
		},
		{
			name:   "Grep は、探す場所を言う",
			tool:   "Grep",
			input:  map[string]any{"pattern": "password", "path": "/home/pelican"},
			detail: "path: /home/pelican",
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if _, detail, _ := toolCallOf(t, c.tool, c.input); detail != c.detail {
				t.Errorf("Detail = %q, want %q", detail, c.detail)
			}
		})
	}
}

func TestInputsThatKeepTheDefaultBehaviourAreNotShown(t *testing.T) {
	cases := []struct {
		name   string
		tool   string
		input  map[string]any
		detail string
	}{
		{"サンドボックスの中の Bash", "Bash", map[string]any{"command": "make test", "dangerouslyDisableSandbox": false}, ""},
		{"1か所だけの Edit", "Edit", map[string]any{"file_path": "/work/pelican/order.go", "old_string": "a", "new_string": "b", "replace_all": false}, "-a\n+b"},
		{"セルの書き換え", "NotebookEdit", map[string]any{"notebook_path": "/work/pelican/report.ipynb", "edit_mode": "replace", "new_source": "print(1)"}, "print(1)"},
		{"Summary に出ている場所", "LS", map[string]any{"path": "/work/pelican"}, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if _, detail, _ := toolCallOf(t, c.tool, c.input); detail != c.detail {
				t.Errorf("Detail = %q, want %q", detail, c.detail)
			}
		})
	}
}

func TestACommandTooLongToShowInFullStillSaysThatItLeavesTheSandbox(t *testing.T) {
	command := strings.Repeat("echo dunlin\n", 2000)
	_, detail, _ := toolCallOf(t, "Bash", map[string]any{"command": command, "dangerouslyDisableSandbox": true})
	if len(detail) >= len(command) {
		t.Fatalf("Detail is %d bytes, want the command of %d bytes cut", len(detail), len(command))
	}
	if !strings.HasSuffix(detail, "\n…\n\ndangerouslyDisableSandbox: true") {
		t.Fatalf("Detail ends with %q", detail[len(detail)-80:])
	}
}
