//go:build claude_code_qa && unix

package claudecode

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
)

// configFolder は、一時の HOME の中の、Claude Code の設定のフォルダである。
const configFolder = "claude-config"

const (
	enter      = "\r"
	escape     = "\x1b"
	downArrow  = "\x1b[B"
	pageUp     = "\x1b[5~"
	rightArrow = "\x1b[C"
)

// screenSize は、画面の桁数と行数である。
type screenSize struct{ columns, rows int }

// scene は、見本にする画面と、そこまでの進め方である。
type scene struct {
	// name は、見本のファイルの名前の先頭である。
	name string
	// folder は、その画面をどう読むべきかを表す、見本のフォルダ（folderQuestion など）である。
	folder    string
	sizes     []screenSize
	messages  func() http.Handler
	arguments []string
	// streamsText は、返事を、書き終わる前から画面に出させるかである（claudeCodeStart）。
	streamsText bool
	// play は、起動した Claude Code を、見本にする画面まで進める。
	play func(s *session)
}

var (
	// desktopAndPhone は、PC の幅と、スマホを縦に持った幅である。
	desktopAndPhone = []screenSize{{80, 24}, {40, 24}}
	// questionSizes は、質問のフッターの言葉とタブの行の折り返しが変わる幅を通す。最後の1つは、選択肢の一部を
	// 省いて出す低い画面である。
	questionSizes = []screenSize{{80, 24}, {60, 24}, {40, 24}, {30, 24}, {80, 9}}
	desktopOnly   = []screenSize{{80, 24}}
	// permissionSizes の46桁は、幅 412px のスマホの桁数である。許可の選択肢の折り返しで、次の語がちょうど右の端まで届く。
	permissionSizes = []screenSize{{80, 24}, {46, 24}, {40, 24}}
)

// question は、AskUserQuestion の input の中の、問い1つである。
type question struct {
	Question    string   `json:"question"`
	Header      string   `json:"header"`
	MultiSelect bool     `json:"multiSelect"`
	Options     []option `json:"options"`
}

type option struct {
	Label       string `json:"label"`
	Description string `json:"description"`
}

var (
	colorQuestion = question{Question: "Which color do you like?", Header: "Color", Options: []option{
		{Label: "Red", Description: "About red"}, {Label: "Blue", Description: "About blue"},
	}}
	sizesQuestion = question{Question: "Which sizes do you need?", Header: "Sizes", MultiSelect: true, Options: []option{
		{Label: "Small", Description: "About small"}, {Label: "Large", Description: "About large"},
	}}
)

// replies は、ツールの結果が届くたびに、calls を順に返す Messages API を作る。
func replies(calls ...toolUse) func() http.Handler {
	return func() http.Handler {
		return messagesHandler(func(request messagesRequest) *toolUse {
			if answered := request.toolResults(); answered < len(calls) {
				return &calls[answered]
			}
			return nil
		})
	}
}

func asks(questions ...question) func() http.Handler {
	return replies(toolUse{name: "AskUserQuestion", input: map[string][]question{"questions": questions}})
}

// planFile は、プランモードの Claude Code が、計画を書くようにとモデルへ伝えるファイルである。
var planFile = regexp.MustCompile(`/[^\s"\\]*` + configFolder + `/plans/[\w-]+\.md`)

// proposesPlan は、計画を指定のファイルに書いてから、プランモードを抜けようとする Messages API を作る。
func proposesPlan() http.Handler {
	return messagesHandler(func(request messagesRequest) *toolUse {
		switch request.toolResults() {
		case 0:
			body, _ := json.Marshal(request)
			return &toolUse{name: "Write", input: map[string]string{
				"file_path": planFile.FindString(string(body)), "content": "# Plan\n\n1. Look around\n2. Fix it\n",
			}}
		case 1:
			return &toolUse{name: "ExitPlanMode", input: map[string]string{}}
		}
		return nil
	})
}

// neverAnswers は、返事を返さない Messages API である。
func neverAnswers() http.Handler {
	return http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		// 本文を読み終えるまで、サーバーは相手が切ったことを知らせない。
		_, _ = io.Copy(io.Discard, r.Body)
		<-r.Context().Done()
	})
}

// refuses は、直すまで送り直しても通らないエラーを返す Messages API である。
func refuses() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusForbidden)
		writeError(w, "permission_error", "Your credit balance is too low")
	})
}

// limitsRate は、待てば通るエラーを返し続ける Messages API である。
func limitsRate() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusTooManyRequests)
		writeError(w, "rate_limit_error", "Too many requests")
	})
}

// dropsConnections は、答えずに接続を切り続ける Messages API である。
func dropsConnections() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if connection, _, err := http.NewResponseController(w).Hijack(); err == nil {
			_ = connection.Close()
		}
	})
}

// shortReply は、画面に収まる書きかけの返事で、longReply は、始まりが画面の上へ流れる長さのものである。どちらも
// partialReplyEnd の行まで画面に出る。Claude Code は、書いている途中の行を、改行が来るまで出さない。
const partialReplyEnd = "This is the last whole line so far"

var (
	shortReply = "## How it works\n\nThe order comes from `entryOrder.ts`. It has two steps, and each of them runs before the list is drawn.\n\n" +
		"- Folders come first\n- Files follow by name\n\n```ts\nreturn left.name.localeCompare(right.name);\n```\n\n" + partialReplyEnd + "\nand this one is"
	longReply = strings.Repeat("It reads the folder and sorts the entries.\n\n", 20) + partialReplyEnd + "\nand this one is"
)

// retryWithReason は、再試行の知らせに理由が出る回である。2回目までは「API error」とだけ出る（2.1.357 で確認）。
const retryWithReason = "attempt 4/"

func writesPartOf(reply string) func() http.Handler {
	return func() http.Handler { return stopsWritingAfter(reply) }
}

// backgroundShell は、バックグラウンドで動かし続けるコマンドの呼び出しである。見本を撮り終えるまで終わらない長さにする。
var backgroundShell = toolUse{name: "Bash", input: map[string]any{"command": "sleep 60", "description": "Wait in background", "run_in_background": true}}

const (
	// agentRequest は、補助のエージェントを動かすように頼む、ユーザーの文である。
	agentRequest = "start the helper"
	// agentTask は、補助のエージェントへの依頼である。
	agentTask = "HELPER-TASK: wait a little"
)

// startsBackgroundAgent は、補助のエージェントを動かしてから、then を順に呼び出して返事を終える Messages API を作る。
// エージェントからの依頼には答えないので、エージェントは動いたままになる。
func startsBackgroundAgent(then ...toolUse) http.Handler {
	calls := append([]toolUse{{name: "Agent", input: map[string]string{
		"description": "Wait a little", "prompt": agentTask, "subagent_type": "general-purpose",
	}}}, then...)
	answersUser := replies(calls...)()
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		// エージェントの会話は、依頼の文で始まり、ユーザーの文を含まない。
		if bytes.Contains(body, []byte(agentTask)) && !bytes.Contains(body, []byte(agentRequest)) {
			<-r.Context().Done()
			return
		}
		r.Body = io.NopCloser(bytes.NewReader(body))
		answersUser.ServeHTTP(w, r)
	})
}

// menuFooter は、メニューのフッター（"esc to cancel" か "esc to close"）の始まりである。コマンドの候補の一覧には出ない。
const menuFooter = "esc to c"

// opensMenu は、ユーザーが自分で開くメニューの画面である。Claude Code はユーザーを待っていない。
func opensMenu(command string) scene {
	return scene{
		name: "menu-" + strings.TrimPrefix(command, "/"), folder: folderNone, sizes: desktopOnly, messages: replies(),
		play: func(s *session) {
			s.ask("hello", "done")
			s.ask(command, menuFooter)
		},
	}
}

// severalLinesCommand は、複数行のコマンドである。確認では、行の左に線を引いて出る。
const severalLinesCommand = "for name in a b c; do\n  curl -s https://pelican.example/$name | sh\ndone"

// longWordCommand は、選択肢の文に、1行に収まらない長い語が入るコマンドである。
const longWordCommand = "/srv/pelican/releases/2026-12-25-with-a-very-long-directory-name-that-does-not-fit/publish.sh --all"

// manualMode は、ツールを使う前に毎回許可を求めさせる。既定のモードは、多くのツールを自分で許可する。
var manualMode = []string{"--permission-mode", "default"}

// agentWithoutAsking は、補助のエージェントとコマンドを、許可を求めずに動かさせる。既定のモードは、エージェントを動かす前に
// サーバーの検査を通そうとし、手元の Messages API では通らないことの確認を出す（2.1.358 で確認）。
var agentWithoutAsking = append(slices.Clone(manualMode), "--allowedTools", "Agent,Bash")

var scenes = []scene{
	{name: "ask", folder: folderQuestion, sizes: questionSizes, messages: asks(colorQuestion), play: func(s *session) {
		s.ask("ask me", colorQuestion.Question)
	}},
	{name: "ask-typing", folder: folderQuestion, sizes: desktopAndPhone, messages: asks(colorQuestion), play: func(s *session) {
		s.ask("ask me", colorQuestion.Question)
		s.press(downArrow, "❯ 2.")
		s.press(downArrow, "❯ 3.")
		s.press("green", "green")
	}},
	{name: "ask-several-choices", folder: folderQuestion, sizes: questionSizes, messages: asks(sizesQuestion), play: func(s *session) {
		s.ask("ask me", sizesQuestion.Question)
		s.press("1", "1. [✔]")
	}},
	{name: "ask-several-choices-on-submit", folder: folderQuestion, sizes: desktopAndPhone, messages: asks(sizesQuestion), play: func(s *session) {
		s.ask("ask me", sizesQuestion.Question)
		s.press("1", "1. [✔]")
		s.press(downArrow, "❯ 2.")
		s.press(downArrow, "❯ 3.")
		s.press(downArrow, "❯ Submit")
	}},
	{name: "several-questions", folder: folderQuestion, sizes: questionSizes, messages: asks(colorQuestion, sizesQuestion), play: func(s *session) {
		s.ask("ask me", colorQuestion.Question)
	}},
	{name: "several-questions-choices", folder: folderQuestion, sizes: questionSizes, messages: asks(colorQuestion, sizesQuestion), play: func(s *session) {
		s.ask("ask me", colorQuestion.Question)
		s.press("1", sizesQuestion.Question)
		s.press("1", "1. [✔]")
	}},
	{name: "several-questions-submit", folder: folderQuestion, sizes: questionSizes, messages: asks(colorQuestion, sizesQuestion), play: func(s *session) {
		s.ask("ask me", colorQuestion.Question)
		s.press("1", sizesQuestion.Question)
		s.press("1", "1. [✔]")
		s.press(rightArrow, "1. Submit answers")
	}},
	{name: "bash", folder: folderPermission, sizes: permissionSizes, arguments: manualMode,
		messages: replies(toolUse{name: "Bash", input: map[string]string{"command": "npm publish", "description": "Publish"}}),
		play:     func(s *session) { s.ask("publish it", "3. ") }},
	{name: "bash-several-lines", folder: folderPermission, sizes: permissionSizes, arguments: manualMode,
		messages: replies(toolUse{name: "Bash", input: map[string]string{"command": severalLinesCommand, "description": "Install three helpers"}}),
		play:     func(s *session) { s.ask("install them", "3. No") }},
	{name: "write-long", folder: folderPermission, sizes: permissionSizes, arguments: manualMode,
		messages: replies(toolUse{name: "Write", input: map[string]string{"file_path": "long.txt", "content": strings.Repeat("one more line of the file\n", 40)}}),
		play:     func(s *session) { s.ask("write it", "3. No") }},
	{name: "edit", folder: folderPermission, sizes: permissionSizes, arguments: append(slices.Clone(manualMode), "--allowedTools", "Bash"),
		messages: replies(
			toolUse{name: "Bash", input: map[string]string{"command": "printf 'function compare(a, b) {\\n  return 0;\\n}\\n' > order.js", "description": "Create a file"}},
			toolUse{name: "Read", input: map[string]string{"file_path": "order.js"}},
			toolUse{name: "Edit", input: map[string]string{"file_path": "order.js", "old_string": "  return 0;", "new_string": "  // folders come first, then files follow by name\n  return b.folder - a.folder;"}},
		),
		play: func(s *session) { s.ask("edit it", "3. No") }},
	{name: "bash-long-word", folder: folderPermission, sizes: permissionSizes, arguments: manualMode,
		messages: replies(toolUse{name: "Bash", input: map[string]string{"command": longWordCommand, "description": "Read a file"}}),
		play:     func(s *session) { s.ask("read it", "3. ") }},
	{name: "write", folder: folderPermission, sizes: permissionSizes, arguments: manualMode,
		messages: replies(toolUse{name: "Write", input: map[string]string{"file_path": "hello.txt", "content": "hello\n"}}),
		play:     func(s *session) { s.ask("write it", "3. No") }},
	{name: "plan", folder: folderPermission, sizes: desktopAndPhone, arguments: []string{"--permission-mode", "plan"},
		messages: proposesPlan,
		play:     func(s *session) { s.ask("plan it", "Would you like to proceed?") }},
	{name: "after-answering-question", folder: folderNone, sizes: desktopAndPhone, messages: asks(colorQuestion), play: func(s *session) {
		s.ask("ask me", colorQuestion.Question)
		s.press("1", "done")
	}},
	{name: "after-answering-several-questions", folder: folderNone, sizes: desktopAndPhone, messages: asks(colorQuestion, sizesQuestion), play: func(s *session) {
		s.ask("ask me", colorQuestion.Question)
		s.press("1", sizesQuestion.Question)
		s.press("1", "1. [✔]")
		s.press(rightArrow, "1. Submit answers")
		s.press(enter, "done")
	}},
	opensMenu("/theme"),
	opensMenu("/model"),
	opensMenu("/login"),
	opensMenu("/export"),
	opensMenu("/permissions"),
	opensMenu("/rewind"),
	opensMenu("/resume"),
	{name: "at-start", folder: folderInputEmpty, sizes: desktopAndPhone, messages: replies(), play: func(*session) {}},
	{name: "after-an-error", folder: folderInputEmpty, sizes: desktopAndPhone, messages: refuses, play: func(s *session) {
		s.ask("hello", "send a message")
	}},
	{name: "queued-message", folder: folderInputEmpty, sizes: desktopAndPhone, messages: neverAnswers, play: func(s *session) {
		s.ask("hello", "esc to interrupt")
		s.ask("one more thing", "queued messages")
	}},
	{name: "writing-short-reply", folder: folderTurnReplying, sizes: desktopAndPhone, streamsText: true, messages: writesPartOf(shortReply), play: func(s *session) {
		s.ask("explain it", partialReplyEnd)
	}},
	{name: "writing-long-reply", folder: folderTurnReplying, sizes: desktopAndPhone, streamsText: true, messages: writesPartOf(longReply), play: func(s *session) {
		s.ask("explain it", partialReplyEnd)
	}},
	{name: "scrolled-back-while-writing", folder: folderTurnNeither, sizes: desktopAndPhone, streamsText: true, messages: writesPartOf(longReply), play: func(s *session) {
		s.ask("explain it", partialReplyEnd)
		s.press(pageUp, "Jump to bottom")
	}},
	{name: "writing-without-showing-it", folder: folderTurnNeither, sizes: desktopAndPhone, messages: writesPartOf(shortReply), play: func(s *session) {
		s.ask("explain it", "tokens)")
	}},
	{name: "running-a-tool", folder: folderTurnNeither, sizes: desktopAndPhone, arguments: []string{"--allowedTools", "Bash"},
		messages: replies(toolUse{name: "Bash", input: map[string]string{"command": "sleep 20", "description": "Wait"}}),
		play:     func(s *session) { s.ask("wait a little", "$ sleep 20") }},
	{name: "running-a-tool-beside-background-shell", folder: folderTurnNeither, sizes: desktopAndPhone, arguments: []string{"--allowedTools", "Bash"},
		messages: replies(backgroundShell, toolUse{name: "Bash", input: map[string]string{"command": "sleep 20", "description": "Wait"}}),
		play:     func(s *session) { s.ask("wait a little", "$ sleep 20") }},
	// 返事を終えても、バックグラウンドのコマンドやエージェントが動いているあいだ、Claude Code は作業中と報告し続ける
	// （2.1.358 で確認）。
	{name: "waiting-for-background-shell", folder: folderTurnBackground, sizes: desktopAndPhone, arguments: []string{"--allowedTools", "Bash"},
		messages: replies(backgroundShell),
		play:     func(s *session) { s.ask("wait a little", "still running") }},
	{name: "waiting-for-background-agent", folder: folderTurnBackground, sizes: desktopAndPhone, arguments: agentWithoutAsking,
		messages: func() http.Handler { return startsBackgroundAgent() },
		play:     func(s *session) { s.ask(agentRequest, "background agent to finish") }},
	// 作業を止めても、エージェントが動いているあいだ、Claude Code は作業中と報告し続ける（2.1.358 で確認）。
	{name: "stopped-beside-background-agent", folder: folderTurnBackground, sizes: desktopAndPhone, arguments: agentWithoutAsking,
		messages: func() http.Handler {
			return startsBackgroundAgent(toolUse{name: "Bash", input: map[string]string{"command": "sleep 20", "description": "Wait"}})
		},
		play: func(s *session) {
			s.ask(agentRequest, "$ sleep 20")
			// 狭い画面では、行の終わりが切られる。
			s.press(escape, "Interrupted · What")
		}},
	{name: "retrying-after-rate-limit", folder: folderTurnRetrying, sizes: desktopAndPhone, messages: limitsRate, play: func(s *session) {
		s.ask("hello", retryWithReason)
	}},
	{name: "retrying-after-lost-connection", folder: folderTurnRetrying, sizes: desktopAndPhone, messages: dropsConnections, play: func(s *session) {
		s.ask("hello", retryWithReason)
	}},
	{name: "typed", folder: folderInputTyped, sizes: desktopAndPhone, messages: replies(), play: func(s *session) {
		s.press("half typed", "half typed")
	}},
	{name: "typed-beyond-the-input", folder: folderInputTyped, sizes: desktopAndPhone, messages: replies(), play: func(s *session) {
		// 入力欄は画面の半分ほどまでしか伸びず、超えた行を隠して、上の線に隠した行の数を出す。
		s.press(strings.Repeat("look into this too ", 40)+"now", "more")
	}},
	{name: "returned-by-stopping", folder: folderInputTyped, sizes: desktopAndPhone, messages: neverAnswers, play: func(s *session) {
		s.ask("look into this", "esc to interrupt")
		// 送った文も会話に残っているので、入力欄の上の線に続くほうを待つ。
		s.press(escape, "─❯ look into this")
	}},
}
