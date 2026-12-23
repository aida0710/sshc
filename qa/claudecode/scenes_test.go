//go:build claude_code_qa && unix

package claudecode

import (
	"encoding/json"
	"io"
	"net/http"
	"regexp"
	"strings"
)

// configFolder は、一時の HOME の中の、Claude Code の設定のフォルダである。
const configFolder = "claude-config"

const (
	enter      = "\r"
	escape     = "\x1b"
	downArrow  = "\x1b[B"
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

// manualMode は、ツールを使う前に毎回許可を求めさせる。既定のモードは、多くのツールを自分で許可する。
var manualMode = []string{"--permission-mode", "default"}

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
	{name: "bash", folder: folderPermission, sizes: desktopAndPhone, arguments: manualMode,
		messages: replies(toolUse{name: "Bash", input: map[string]string{"command": "npm publish", "description": "Publish"}}),
		play:     func(s *session) { s.ask("publish it", "3. ") }},
	{name: "write", folder: folderPermission, sizes: desktopAndPhone, arguments: manualMode,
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
