package claudecode_test

import (
	"testing"

	"sshc/internal/claudecode"
)

// onlyPrompt は、発言1つだけの会話の、その発言の文を返す。
func onlyPrompt(t *testing.T, content any) string {
	t.Helper()
	conversation := readConversation(t, userLine(t, "u1", content))
	if len(conversation.Entries) != 1 || conversation.Entries[0].Kind != claudecode.EntryPrompt {
		t.Fatalf("the conversation has %+v, want one prompt", conversation.Entries)
	}
	return conversation.Entries[0].Text
}

// 記録の文は、Claude Code 2.1.357 に貼り付けて取ったものである。
func TestPastedTextIsShownWithoutTheTagsClaudeCodePutAroundIt(t *testing.T) {
	for name, test := range map[string]struct{ recorded, want string }{
		"only a paste": {
			recorded: "\n\n<pasted_content id=\"5a95\">\none\ntwo\n\nthree\nfour\n</pasted_content id=\"5a95\">\n",
			want:     "one\ntwo\n\nthree\nfour",
		},
		"a paste in the middle of typed text": {
			recorded: "typed before \n\n<pasted_content id=\"b97f\">\nmiddle\npasted\ntext\nfour\n</pasted_content id=\"b97f\">\n\n typed after",
			want:     "typed before middle\npasted\ntext\nfour\n typed after",
		},
		"a paste ending with a newline": {
			recorded: "\n\n<pasted_content id=\"17fa\">\none\ntwo\nthree\nfour\n</pasted_content id=\"17fa\">\n\ntail",
			want:     "one\ntwo\nthree\nfour\ntail",
		},
		"a blank line typed after the paste": {
			recorded: "x \n\n<pasted_content id=\"1415\">\n1\n2\n3\n4\n</pasted_content id=\"1415\">\n\n\ny",
			want:     "x 1\n2\n3\n4\n\ny",
		},
		"two pastes with text between them": {
			recorded: "see \n\n<pasted_content id=\"5a95\">\na\nb\nc\nd\n</pasted_content id=\"5a95\">\n\n and \n\n<pasted_content id=\"5a95\">\ne\nf\ng\nh\n</pasted_content id=\"5a95\">\n",
			want:     "see a\nb\nc\nd\n and e\nf\ng\nh",
		},
		"two pastes in a row": {
			recorded: "\n\n<pasted_content id=\"17fa\">\n1\n2\n3\n4\n</pasted_content id=\"17fa\">\n\n\n<pasted_content id=\"17fa\">\n5\n6\n7\n8\n</pasted_content id=\"17fa\">\n",
			want:     "1\n2\n3\n4\n5\n6\n7\n8",
		},
		"a paste sent while Claude Code was working": {
			recorded: "<pasted_content id=\"a70f\">\nqueued paste\nb\nc\nd\n</pasted_content id=\"a70f\">",
			want:     "queued paste\nb\nc\nd",
		},
	} {
		t.Run(name, func(t *testing.T) {
			if got := onlyPrompt(t, test.recorded); got != test.want {
				t.Fatalf("as text: shown %q, want %q", got, test.want)
			}
			blocks := []map[string]any{{"type": "text", "text": test.recorded}}
			if got := onlyPrompt(t, blocks); got != test.want {
				t.Fatalf("as a block: shown %q, want %q", got, test.want)
			}
		})
	}
}

// Claude Code は、ユーザーの文にある同じ字を、自分のタグと見分けられるように \ を足して書く。
func TestTheTagAPersonWroteIsShownAsTheyWroteIt(t *testing.T) {
	for name, test := range map[string]struct{ recorded, want string }{
		"typed": {
			recorded: `what is <\pasted_content id="abcd">x<\/pasted_content> or <\Pasted_Content>, <\ pasted_content>, <pasted_contents>`,
			want:     `what is <pasted_content id="abcd">x</pasted_content> or <Pasted_Content>, < pasted_content>, <pasted_contents>`,
		},
		"typed with more backslashes": {
			recorded: `<\\pasted_content> and <\\/pasted_content>`,
			want:     `<\\pasted_content> and <\\/pasted_content>`,
		},
		"inside a paste": {
			recorded: "\n\n<pasted_content id=\"5a95\">\nif tag == \"<\\pasted_content>\" {\n\treturn \"<\\/pasted_content>\"\n}\n// end\n</pasted_content id=\"5a95\">\n",
			want:     "if tag == \"<pasted_content>\" {\n\treturn \"</pasted_content>\"\n}\n// end",
		},
	} {
		t.Run(name, func(t *testing.T) {
			if got := onlyPrompt(t, test.recorded); got != test.want {
				t.Fatalf("shown %q, want %q", got, test.want)
			}
		})
	}
}

// 貼り付けを包まない古いバージョンの Claude Code の記録には、ユーザーが打った同じ字がそのまま入っている。
func TestTextThatIsNotInTheFormClaudeCodeWritesIsLeftAsItIs(t *testing.T) {
	for name, text := range map[string]string{
		"a tag without an identifier":      "<pasted_content>\none\n</pasted_content>",
		"a tag in the middle of a line":    "write <pasted_content id=\"5a95\">\none\n</pasted_content id=\"5a95\">",
		"a tag that is not closed":         "<pasted_content id=\"5a95\">\none",
		"a tag closed with another number": "<pasted_content id=\"5a95\">\none\n</pasted_content id=\"5a96\">",
		"a tag closed inside a line":       "<pasted_content id=\"5a95\">\none </pasted_content id=\"5a95\">",
		"a tag with more after it closes":  "<pasted_content id=\"5a95\">\none\n</pasted_content id=\"5a95\"> two",
	} {
		t.Run(name, func(t *testing.T) {
			if got := onlyPrompt(t, text); got != text {
				t.Fatalf("shown %q, want it as it is", got)
			}
		})
	}
}

// 貼り付けた中身が、Claude Code の差し込む知らせと同じ字で始まっていても、ユーザーの発言である。
func TestPastedTextThatLooksLikeANoticeIsStillAPrompt(t *testing.T) {
	const pasted = "<system-reminder>\none\ntwo\n</system-reminder>"
	if got := onlyPrompt(t, "\n\n<pasted_content id=\"5a95\">\n"+pasted+"\n</pasted_content id=\"5a95\">\n"); got != pasted {
		t.Fatalf("shown %q, want %q", got, pasted)
	}
}

func TestQueuedPromptIsShownWithoutTheTagsAroundThePastedText(t *testing.T) {
	const recorded = "read \n\n<pasted_content id=\"a70f\">\np\nq\nr\ns\n</pasted_content id=\"a70f\">"
	queued := readConversation(t, userLine(t, "u1", "first"), queueLine(1, "enqueue", recorded))
	if len(queued.Queued) != 1 || queued.Queued[0] != "read p\nq\nr\ns" {
		t.Fatalf("queued = %q, want the text without the tags", queued.Queued)
	}
	// 記録の出し入れは、記録に書かれたままの文で突き合わせる。
	removed := readConversation(t, userLine(t, "u1", "first"), queueLine(1, "enqueue", recorded), queueLine(2, "remove", recorded))
	if len(removed.Queued) != 0 {
		t.Fatalf("queued = %q after the prompt was taken, want none", removed.Queued)
	}
}
