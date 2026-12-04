package terminal_test

import (
	"strings"
	"testing"
	"unicode/utf8"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// geminiCLITitleWidth は、Gemini CLI が送るタイトルの長さである。Gemini CLI は、どのタイトルも 80 文字まで
// 空白で埋めて送る（packages/cli/src/utils/windowTitle.ts の computeTerminalTitle）。
const geminiCLITitleWidth = 80

// geminiCLITitle は、Gemini CLI が title を送るときのシーケンスである。
func geminiCLITitle(title string) string {
	padding := max(geminiCLITitleWidth-utf8.RuneCountInString(title), 0)
	return "\x1b]0;" + title + strings.Repeat(" ", padding) + "\a"
}

// openShellWithOutput は、シェルのセッションと、その出力を送る process を返す。
func openShellWithOutput(t *testing.T) (*terminal.Session, *fakeProcess) {
	t.Helper()
	registry, starter := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	session := openShell(t, registry)
	return session, starter.last()
}

func TestGeminiCLITitlesShowWhetherItIsWorkingOrWaiting(t *testing.T) {
	cases := []struct {
		name, title string
		want        terminal.ProgramStatusState
	}{
		{"working", "✦  Working… (sshc)", terminal.ProgramStatusWorking},
		{"a thought shown in the title", "✦  Reading the session list (sshc)", terminal.ProgramStatusWorking},
		{"a shell command that prints nothing", "⏲  Working… (sshc)", terminal.ProgramStatusWorking},
		{"waiting for the person", "✋  Action Required (sshc)", terminal.ProgramStatusBlocked},
		{"a folder name the session list cuts", "✋  Action Required (a-folder-name-long-enough-to-be-cut-in-the-list)", terminal.ProgramStatusBlocked},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			session, process := openShellWithOutput(t)
			process.feed(geminiCLITitle(test.title))
			testwait.Until(t, func() bool { return programStatusOf(session) == test.want })
			// 「Action Required」は、ツールの許可、ask_user の問い、入力を待っているらしいシェルのどれでも出るので、
			// 何を待っているかは言わない。
			if status := session.View().ProgramStatus; status.Kind != "" || status.App != "gemini-cli" {
				t.Fatalf("status = %+v, want no kind from gemini-cli", status)
			}
		})
	}
}

func TestGeminiCLIStatusEndsWhenItIsReadyOrLeaves(t *testing.T) {
	session, process := openShellWithOutput(t)
	process.feed(geminiCLITitle("✦  Reading the session list (sshc)"))
	testwait.Until(t, func() bool { return programStatusOf(session) == terminal.ProgramStatusWorking })
	working := session.View().ProgramStatus.Version

	// 考えていることの見出しが変わっても、同じ作業である。
	process.feed(geminiCLITitle("✦  Planning the fix (sshc)"))
	testwait.Until(t, func() bool { return session.View().Title == "✦  Planning the fix (sshc)" })
	if version := session.View().ProgramStatus.Version; version != working {
		t.Fatalf("version = %d after a new thought, want %d", version, working)
	}

	// Ready は、終えたときにも、取り消したときや断ったときにも出るので、完了とは言わない。
	process.feed(geminiCLITitle("◇  Ready (sshc)"))
	testwait.Until(t, func() bool { return programStatusOf(session) == "" })

	process.feed(geminiCLITitle("✋  Action Required (sshc)"))
	testwait.Until(t, func() bool { return programStatusOf(session) == terminal.ProgramStatusBlocked })
	// Gemini CLI は、終わるときにタイトルを空にする。
	process.feed("\x1b]0;\a")
	testwait.Until(t, func() bool { return programStatusOf(session) == "" })
}

func TestAGeminiCLIWaitIsHeardWithTheTitleThatSaysIt(t *testing.T) {
	_, process, log := openWatchedShell(t)
	process.feed(geminiCLITitle("✦  Working… (sshc)"))
	process.feed(geminiCLITitle("✋  Action Required (sshc)"))

	// 通知は、待っていると言ったタイトルを名前にする。その前の「Working…」ではない。
	changes := log.waitForCount(t, 1)
	if changes[0].SessionTitle != "✋  Action Required (sshc)" || changes[0].Status == nil {
		t.Fatalf("change = %+v, want the wait named by its own title", changes[0])
	}
}

func TestAShellPromptEndsWhatGeminiCLIWasDoing(t *testing.T) {
	session, process := openShellWithOutput(t)
	process.feed(geminiCLITitle("✋  Action Required (sshc)"))
	testwait.Until(t, func() bool { return programStatusOf(session) == terminal.ProgramStatusBlocked })

	// 強制終了された Gemini CLI は、タイトルを空にしない。
	process.feed("\x1b]133;A\a$ ")
	testwait.Until(t, func() bool { return programStatusOf(session) == "" })
}

func TestTitlesOfOtherProgramsShowNoStatus(t *testing.T) {
	for name, sequence := range map[string]string{
		"Gemini CLI with dynamic titles turned off": geminiCLITitle("Gemini CLI (sshc)"),
		"the same words without the mark":           geminiCLITitle("Action Required (sshc)"),
		"a shell prompt":                            "\x1b]0;user@r100: ~/sshc\a",
		"Claude Code":                               "\x1b]0;✳ API認証の修正\a",
		"Codex CLI waiting":                         "\x1b]0;[ ! ] Action Required | sshc\a",
	} {
		t.Run(name, func(t *testing.T) {
			session, process := openShellWithOutput(t)
			process.feed(sequence)
			testwait.Until(t, func() bool { return session.View().Title != "zsh" })
			if status := session.View().ProgramStatus; status != nil {
				t.Fatalf("status = %+v, want none", status)
			}
		})
	}
}
