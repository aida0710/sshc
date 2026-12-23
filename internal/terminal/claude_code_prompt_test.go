package terminal

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/third_party/vt"
)

// claudeCodePromptScreens は、本物の Claude Code が描いた画面を持つ。フォルダの名前が、その画面をどう読むべきかを
// 表す。
//
// 名前にバージョンがあるものは、make qa-claude-code が PTY から撮ったものである。無いものは、2.1.318 が tmux 3.6 の
// 中で描いたものを、エンジンのエミュレーターが読んだ形で、ユーザー名とホスト名は置き換えてある。
//
// question/several-questions-review-2.1.336-80x24.txt だけは撮ったものではない。2.1.318 の同じ画面から、2.1.336 が
// 描かない "Ready to submit your answers?" の行を除いて作った。2.1.336 がスマホのターミナルに描いた同じタブの
// スクリーンショットと、本体の描き方（見出し、答え、選択肢の順）で確かめた。
const claudeCodePromptScreens = "testdata/claude_code_prompts"

// screenWithText は、その大きさのエミュレーターが、text を1行ずつ出したあとに見せる画面である。
func screenWithText(text string, cols, rows int) [][]string {
	emulator := vt.NewSnapshotEmulator(cols, rows)
	_, _ = emulator.WriteString(strings.ReplaceAll(strings.TrimRight(text, "\n"), "\n", "\r\n"))
	return emulator.ShownCells()
}

func TestEveryRecordedScreenReadsAsWhatItShows(t *testing.T) {
	kinds := map[string]ProgramStatusKind{"permission": ProgramStatusPermission, "question": ProgramStatusQuestion, "none": ""}
	for directory, want := range kinds {
		paths, err := filepath.Glob(filepath.Join(claudeCodePromptScreens, directory, "*.txt"))
		if err != nil || len(paths) == 0 {
			t.Fatalf("no screens in %s (%v)", directory, err)
		}
		for _, path := range paths {
			t.Run(directory+"/"+filepath.Base(path), func(t *testing.T) {
				text, err := os.ReadFile(path)
				if err != nil {
					t.Fatal(err)
				}
				var cols, rows int
				name := strings.TrimSuffix(filepath.Base(path), ".txt")
				if _, err := fmt.Sscanf(name[strings.LastIndexByte(name, '-')+1:], "%dx%d", &cols, &rows); err != nil {
					t.Fatalf("no size in the file name: %v", err)
				}
				got, asking := claudeCodePromptOnScreen(screenWithText(string(text), cols, rows))
				if got != want || asking != (want != "") {
					t.Fatalf("read as %q (asking %v), want %q on this screen:\n%s", got, asking, want, text)
				}
			})
		}
	}
}

func TestAQuestionIsReadInAnyPaneOfASplitWindow(t *testing.T) {
	question := []string{
		"Do you want to proceed?",
		" ❯ 1. Yes",
		"   2. No",
	}
	tests := map[string]string{
		"left":         "%-26s│other pane",
		"right":        "other pane          │%s",
		"middle":       "a │%-26s│ b",
		"heavy border": "other pane          ┃%s",
	}
	for name, layout := range tests {
		t.Run(name, func(t *testing.T) {
			var rows []string
			for _, row := range question {
				rows = append(rows, fmt.Sprintf(layout, row))
			}
			if kind, _ := claudeCodePromptOnScreen(screenWithText(strings.Join(rows, "\n"), 60, 5)); kind != ProgramStatusPermission {
				t.Fatalf("read as %q, want permission", kind)
			}
		})
	}
}

func TestAPaneBorderUnderTheOptionsEndsThePane(t *testing.T) {
	screen := screenWithText("Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n────────────\n$ ls", 40, 8)
	if kind, _ := claudeCodePromptOnScreen(screen); kind != ProgramStatusPermission {
		t.Fatalf("read as %q, want permission", kind)
	}
}

func TestAQuestionUnderItsHeadingIsReadWhateverItsFooterSays(t *testing.T) {
	for _, heading := range []string{"Ask · Color", "Ask  Color ✔   Sizes   Submit", "ASK  Color"} {
		t.Run(heading, func(t *testing.T) {
			screen := screenWithText("────────────\n  "+heading+"\n\n  Which?\n  ❯ 1. Red\n    2. Blue\n\n  pick one with the keys", 60, 10)
			if kind, _ := claudeCodePromptOnScreen(screen); kind != ProgramStatusQuestion {
				t.Fatalf("read as %q, want question", kind)
			}
		})
	}
}

func TestAListUnderAnotherHeadingIsNotAQuestion(t *testing.T) {
	screen := screenWithText("────────────\n  Asking around\n\n  ❯ 1. Red\n    2. Blue\n\n  enter to save · esc to cancel", 60, 10)
	if kind, asking := claudeCodePromptOnScreen(screen); asking {
		t.Fatalf("read as %q, want no question", kind)
	}
}

func TestAFooterFollowedByAShellPromptIsNotAQuestion(t *testing.T) {
	screen := screenWithText("❯ 1. A\n  2. B\n\nEnter to select · ↑/↓ to navigate · Esc to cancel\n$ ", 60, 8)
	if kind, asking := claudeCodePromptOnScreen(screen); asking {
		t.Fatalf("read as %q, want no question", kind)
	}
}

// 下に何も残さないプログラムが出した文字は、問いそのもののように読める。代替画面で残っている誤検出はこれで
// ある。画面の最後の行は tmux のステータス行として飛ばすが、tmux の外では、ページャー自身の最後の行が同じに
// 見える。
func TestTheWordsOfAQuestionWithNothingUnderThemReadAsAQuestion(t *testing.T) {
	tests := map[string]string{
		"watch":             "Every 2.0s: cat prompt.txt\n\nDo you want to proceed?\n ❯ 1. Yes\n   2. No",
		"less outside tmux": "Do you want to proceed?\n ❯ 1. Yes\n   2. No\n\n\n\n\nprompt.txt (END)",
	}
	for name, text := range tests {
		t.Run(name, func(t *testing.T) {
			if kind, _ := claudeCodePromptOnScreen(screenWithText(text, 40, 8)); kind != ProgramStatusPermission {
				t.Fatalf("read as %q, want permission", kind)
			}
		})
	}
}
