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
	// maximumEntryImages は、1つの項目に付ける画像の数の上限である。
	maximumEntryImages = 16
	// maximumQueuedPrompts は、順番待ちとして持つ発言の数の上限である。ユーザーが作業中に続けて送る数より多い。
	maximumQueuedPrompts = 32
	// maximumQueuedPromptBytes は、順番待ちの発言1つとして返す大きさの上限である。画面は始めの部分を出す。
	maximumQueuedPromptBytes = 4 << 10
	// maximumSettingNameBytes は、モデルやモードの名前として読む長さの上限である。実物は30バイトほど。
	maximumSettingNameBytes = 96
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
	// Effort は Claude の発言の行が、PermissionMode は type が permission-mode の行が持つ。
	Effort         string `json:"effort"`
	PermissionMode string `json:"permissionMode"`
	Message        struct {
		Model   string          `json:"model"`
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	// Attachment は、type が attachment の行の中身である。Claude Code が作業している途中で受け取ったユーザーの
	// 発言は、発言の行ではなく、この形（Type が queued_command）で書かれる。
	Attachment struct {
		Type   string          `json:"type"`
		Prompt json.RawMessage `json:"prompt"`
		Origin struct {
			Kind string `json:"kind"`
		} `json:"origin"`
	} `json:"attachment"`
}

// userContent は、この行がユーザーの発言なら、その中身（文か、ブロックの並び）を返す。発言の行と、作業の途中で
// 受け取った発言の行がこれに当たる。終わったタスクの知らせのように、Claude Code が自分で差し込んだものは違う。
func (line transcriptLine) userContent() (json.RawMessage, bool) {
	switch {
	case line.Type == "user":
		return line.Message.Content, true
	case line.Type == "attachment" && line.Attachment.Type == "queued_command" && line.Attachment.Origin.Kind == "human":
		return line.Attachment.Prompt, true
	}
	return nil, false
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
	// Source は、画像のブロックの中身である。
	Source struct {
		Type      string `json:"type"`
		MediaType string `json:"media_type"`
		Data      string `json:"data"`
	} `json:"source"`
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
	// model、effort、permissionMode は、最後に読んだ行が言ったものである。
	model, effort, permissionMode string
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
	if line.Type == "permission-mode" {
		b.permissionMode = settingName(line.PermissionMode)
		return
	}
	if content, ok := line.userContent(); ok {
		b.addUserContent(line.UUID, content)
		return
	}
	switch line.Type {
	case "assistant":
		b.noteModel(line)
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

// addUserContent は、ユーザーの発言の行の中身を足す。id は行の番号である。
func (b *conversationBuilder) addUserContent(id string, content json.RawMessage) {
	var text string
	if json.Unmarshal(content, &text) == nil {
		_ = b.addUserText(id, text)
		return
	}
	// 発言に付けた画像は、同じ行の文の項目に入れる。文の無い発言（画像だけを貼った）は、画像だけの項目にする。
	var images []Image
	prompt := -1
	for index, block := range blocksOf(content) {
		switch block.Type {
		case "text":
			if b.addUserText(id+"/"+strconv.Itoa(index), block.Text) && prompt < 0 {
				prompt = len(b.entries) - 1
			}
		case "image":
			if image, ok := b.imageAt(block, strconv.Itoa(index)); ok {
				images = append(images, image)
			}
		case "tool_result":
			b.finishTool(block, index)
		}
	}
	if len(images) == 0 {
		return
	}
	if prompt < 0 {
		b.entries = append(b.entries, Entry{ID: id + "/images", Kind: EntryPrompt, Offset: b.offset})
		prompt = len(b.entries) - 1
	}
	b.entries[prompt].Images = images
	// 画像そのものを出すので、Claude Code が入力欄で画像の代わりに出していた印は、文から外す。
	b.entries[prompt].Text = strings.TrimSpace(imageMark.ReplaceAllString(b.entries[prompt].Text, ""))
}

// imageMark は、Claude Code が、入力欄に付けた画像の代わりに発言の文に残す印である（[Image #1]）。
var imageMark = regexp.MustCompile(`\[Image #\d+\] ?`)

// imageAt は、いま読んでいる行の、番号 path のブロックの画像を返す。画面に出せる種類の画像でなければ false。
func (b *conversationBuilder) imageAt(block contentBlock, path string) (Image, bool) {
	if block.Source.Type != "base64" || !shownImageTypes[block.Source.MediaType] {
		return Image{}, false
	}
	return Image{ID: strconv.FormatInt(b.offset, 10) + "-" + path, MediaType: block.Source.MediaType}, true
}

// insertedByClaudeCode は、Claude Code が会話に差し込む知らせの始まりである（終わったタスク、スラッシュコマンドと
// その出力、! で打ったコマンド、差し込んだ注意、作業を止めたことの印）。ユーザーが打った < で始まる発言（HTML の貼り付けなど）は
// これに当たらない。
var insertedByClaudeCode = regexp.MustCompile(`^(<(task-notification|command-(name|message|args)|local-command-(stdout|stderr|caveat)|bash-(input|stdout|stderr)|system-reminder)>|\[Request interrupted by user)`)

// addUserText は、ユーザーが打った発言を足す。Claude Code が差し込んだ知らせは、ユーザーの言葉ではないので足さない。
// 足したかを返す。
func (b *conversationBuilder) addUserText(id string, text string) bool {
	text = strings.TrimSpace(text)
	if text == "" || insertedByClaudeCode.MatchString(text) {
		return false
	}
	b.entries = append(b.entries, Entry{ID: id, Kind: EntryPrompt, Offset: b.offset, Text: bounded(text, maximumTextBytes)})
	return true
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
// blockIndex は、結果のブロックの、行の中の番号である。
func (b *conversationBuilder) finishTool(result contentBlock, blockIndex int) {
	index, ok := b.toolEntries[result.ToolUseID]
	if !ok {
		return
	}
	for inner, block := range blocksOf(result.Content) {
		if block.Type != "image" || len(b.entries[index].Images) >= maximumEntryImages {
			continue
		}
		if image, ok := b.imageAt(block, strconv.Itoa(blockIndex)+"-"+strconv.Itoa(inner)); ok {
			b.entries[index].Images = append(b.entries[index].Images, image)
		}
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

// noteModel は、Claude の発言の行から、その発言に使ったモデルと effort を覚える。Claude Code が API を呼ばずに
// 自分で書いた発言（エラーの知らせ）は、モデルを "<synthetic>" と言うので使わない。
func (b *conversationBuilder) noteModel(line transcriptLine) {
	if model := settingName(line.Message.Model); model != "" && !strings.HasPrefix(model, "<") {
		b.model = model
	}
	if effort := settingName(line.Effort); effort != "" {
		b.effort = effort
	}
}

// settingName は、設定の名前として画面に出せる長さのものだけを返す。
func settingName(name string) string {
	if len(name) > maximumSettingNameBytes {
		return ""
	}
	return name
}
