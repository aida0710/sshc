package claudecode

import (
	"encoding/json"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	// maximumTextBytes は、1つの発言として返す大きさの上限である。
	maximumTextBytes = 64 << 10
	// maximumToolTextBytes は、道具の入力と結果のそれぞれとして返す大きさの上限である。ビルドのログのような
	// 長い結果は、始めの部分で足りる。全部はターミナルにある。
	maximumToolTextBytes = 16 << 10
	// maximumSummaryRunes は、道具の1行の説明の長さの上限である。画面は1行に収まる分だけを出す。
	maximumSummaryRunes = 200
	// maximumQueuedPrompts は、順番待ちとして持つ発言の数の上限である。ユーザーが作業中に続けて送る数より多い。
	maximumQueuedPrompts = 32
	// maximumQueuedPromptBytes は、順番待ちの発言1つとして返す大きさの上限である。画面は始めの部分を出す。
	maximumQueuedPromptBytes = 4 << 10
	// maximumEntryIDBytes は、項目の番号として使う長さの上限である。Claude Code の番号は40バイトほど。
	maximumEntryIDBytes = 100
	// maximumToolNameRunes は、道具の名前の長さの上限である。MCP の道具は、サーバーの名前が付いて長くなる。
	maximumToolNameRunes = 120
)

// transcriptLine は、記録の1行のうち、会話に使う部分である。
type transcriptLine struct {
	Type             string `json:"type"`
	UUID             string `json:"uuid"`
	IsMeta           bool   `json:"isMeta"`
	IsSidechain      bool   `json:"isSidechain"`
	IsCompactSummary bool   `json:"isCompactSummary"`
	// Operation と Content は、順番待ちの発言の出し入れ（type が queue-operation の行）が持つ。
	Operation string `json:"operation"`
	Content   string `json:"content"`
	Message   struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

// contentBlock は、発言の中の1ブロックである。
type contentBlock struct {
	Type      string          `json:"type"`
	Text      string          `json:"text"`
	ID        string          `json:"id"`
	Name      string          `json:"name"`
	Input     json.RawMessage `json:"input"`
	ToolUseID string          `json:"tool_use_id"`
	Content   json.RawMessage `json:"content"`
	IsError   bool            `json:"is_error"`
}

// conversationBuilder は、記録の行を順に受け取り、会話の項目にする。
type conversationBuilder struct {
	entries []Entry
	// toolEntries は、道具の呼び出しの番号から、entries の中の位置を引く。結果はあとの行で届く。
	toolEntries map[string]int
	// lines は、読んだ行の数である。番号の無い行の項目に、番号の代わりに使う。
	lines int
	// offset は、いま読んでいる行の、記録の中の位置である。
	offset int64
	// queue は、順番を待っている発言である。Claude Code が差し込んだ知らせも、出し入れを数えるために持つ。
	queue []string
}

func newConversationBuilder() *conversationBuilder {
	return &conversationBuilder{toolEntries: map[string]int{}}
}

// addLine は、記録の1行を会話に足す。読めない行と、会話でない行は足さない。
func (b *conversationBuilder) addLine(raw []byte, offset int64) {
	b.lines++
	b.offset = offset
	var line transcriptLine
	if json.Unmarshal(raw, &line) != nil {
		return
	}
	// 項目の番号は画面が項目を見分けるのに使う。無い行と、番号らしくない長さの行には、行の位置から作る。
	if line.UUID == "" || len(line.UUID) > maximumEntryIDBytes {
		line.UUID = "line-" + strconv.Itoa(b.lines)
	}
	// 補助のエージェントの会話、Claude Code が自分で足した発言、要約で置き換えた発言は、ユーザーの会話ではない。
	if line.IsSidechain || line.IsMeta || line.IsCompactSummary {
		return
	}
	switch line.Type {
	case "user":
		b.addUserLine(line)
	case "assistant":
		b.addAssistantLine(line)
	case "queue-operation":
		b.changeQueue(line.Operation, line.Content)
	}
}

// changeQueue は、順番待ちの発言の出し入れ1つを queue に当てる。enqueue は終わりに足し、dequeue は先頭を取り出し、
// remove は同じ文のものを外す（作業の途中で Claude Code が読んだとき）。知らない操作は何もしない。
func (b *conversationBuilder) changeQueue(operation string, content string) {
	switch operation {
	case "enqueue":
		b.queue = append(b.queue, content)
		// 出し入れの一部を読めなかった記録でも、溜まり続けないようにする。
		if len(b.queue) > maximumQueuedPrompts {
			b.queue = b.queue[1:]
		}
	case "dequeue":
		if len(b.queue) > 0 {
			b.queue = b.queue[1:]
		}
	case "remove":
		if index := slices.Index(b.queue, content); index >= 0 {
			b.queue = slices.Delete(b.queue, index, index+1)
		}
	}
}

// queuedPrompts は、順番を待っている発言のうち、ユーザーが送ったものを返す。
func (b *conversationBuilder) queuedPrompts() []string {
	prompts := []string{}
	for _, content := range b.queue {
		text := strings.TrimSpace(content)
		if text == "" || insertedByClaudeCode.MatchString(text) {
			continue
		}
		prompts = append(prompts, bounded(text, maximumQueuedPromptBytes))
	}
	return prompts
}

func (b *conversationBuilder) addUserLine(line transcriptLine) {
	var text string
	if json.Unmarshal(line.Message.Content, &text) == nil {
		b.addUserText(line.UUID, text)
		return
	}
	for index, block := range blocksOf(line.Message.Content) {
		switch block.Type {
		case "text":
			b.addUserText(line.UUID+"/"+strconv.Itoa(index), block.Text)
		case "tool_result":
			b.finishTool(block)
		}
	}
}

// insertedByClaudeCode は、Claude Code が会話に差し込む知らせの始まりである（終わったタスク、スラッシュコマンドと
// その出力、! で打ったコマンド、差し込んだ注意、作業を止めたことの印）。ユーザーが打った < で始まる発言（HTML の貼り付けなど）は
// これに当たらない。
var insertedByClaudeCode = regexp.MustCompile(`^(<(task-notification|command-(name|message|args)|local-command-(stdout|stderr|caveat)|bash-(input|stdout|stderr)|system-reminder)>|\[Request interrupted by user)`)

// addUserText は、ユーザーが打った発言を足す。Claude Code が差し込んだ知らせは、ユーザーの言葉ではないので足さない。
func (b *conversationBuilder) addUserText(id string, text string) {
	text = strings.TrimSpace(text)
	if text == "" || insertedByClaudeCode.MatchString(text) {
		return
	}
	b.entries = append(b.entries, Entry{ID: id, Kind: EntryPrompt, Offset: b.offset, Text: bounded(text, maximumTextBytes)})
}

func (b *conversationBuilder) addAssistantLine(line transcriptLine) {
	for index, block := range blocksOf(line.Message.Content) {
		switch block.Type {
		case "text":
			if text := strings.TrimSpace(block.Text); text != "" {
				b.entries = append(b.entries, Entry{ID: line.UUID + "/" + strconv.Itoa(index), Kind: EntryReply, Offset: b.offset, Text: bounded(text, maximumTextBytes)})
			}
		case "tool_use":
			// 結果は呼び出しの番号で届く。番号の無い呼び出しは、終わったかが分からないので出さない。
			if block.ID == "" || len(block.ID) > maximumEntryIDBytes {
				continue
			}
			call := describeToolCall(block.Name, block.Input)
			b.toolEntries[block.ID] = len(b.entries)
			b.entries = append(b.entries, Entry{ID: block.ID, Kind: EntryTool, Offset: b.offset, Tool: &call})
		}
	}
}

// finishTool は、道具の結果を、その呼び出しの項目に入れる。呼び出しが読んだ範囲より前にある結果は捨てる。
func (b *conversationBuilder) finishTool(result contentBlock) {
	index, ok := b.toolEntries[result.ToolUseID]
	if !ok {
		return
	}
	call := b.entries[index].Tool
	call.Output = bounded(strings.TrimRight(resultText(result.Content), "\n"), maximumToolTextBytes)
	call.State = ToolFinished
	if result.IsError {
		call.State = ToolErrored
	}
}

func blocksOf(content json.RawMessage) []contentBlock {
	var blocks []contentBlock
	if json.Unmarshal(content, &blocks) != nil {
		return nil
	}
	return blocks
}

// resultText は、道具の結果のうち文字の部分を返す。画像などは出さない。
func resultText(content json.RawMessage) string {
	var text string
	if json.Unmarshal(content, &text) == nil {
		return text
	}
	var parts []string
	for _, block := range blocksOf(content) {
		if block.Type == "text" {
			parts = append(parts, block.Text)
		}
	}
	return strings.Join(parts, "\n")
}

// bounded は、text を limit バイトまでにする。文字の途中では切らない。
func bounded(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	cut := limit
	for cut > 0 && !utf8.RuneStart(text[cut]) {
		cut--
	}
	return text[:cut] + "\n…"
}
