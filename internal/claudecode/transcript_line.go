package claudecode

import (
	"encoding/json"
	"regexp"
	"strconv"
	"strings"
	"time"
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
	// maximumEntryIDBytes は、項目の番号として使う長さの上限である。Claude Code の番号は40バイトほど。
	maximumEntryIDBytes = 100
	// maximumToolNameRunes は、道具の名前の長さの上限である。MCP の道具は、サーバーの名前が付いて長くなる。
	maximumToolNameRunes = 120
)

// transcriptLine は、記録の1行のうち、会話に使う部分である。
type transcriptLine struct {
	Type    string `json:"type"`
	Subtype string `json:"subtype"`
	UUID    string `json:"uuid"`
	// ParentUUID は、この行が続く親の行の番号である。会話の最初の行は null。行が書いていなければ空。
	ParentUUID json.RawMessage `json:"parentUuid"`
	// LogicalParentUUID は、会話を要約で縮めた境目の行（親が null）が、縮める前のどの行から続くかである。
	LogicalParentUUID string `json:"logicalParentUuid"`
	IsMeta            bool   `json:"isMeta"`
	IsSidechain       bool   `json:"isSidechain"`
	IsCompactSummary  bool   `json:"isCompactSummary"`
	// IsAPIErrorMessage は、type が assistant の行が、Claude の発言ではなく、API のエラーを知らせる文かである。
	IsAPIErrorMessage bool `json:"isApiErrorMessage"`
	// Operation は、順番待ちの発言の出し入れ（type が queue-operation の行）が持つ。Content は、その発言と、
	// スラッシュコマンドの書き写し（type が system の行）が持つ。
	Operation string `json:"operation"`
	Content   string `json:"content"`
	// Timestamp は、行を書いた時刻（RFC 3339）である。順番待ちに入れた時刻として使う。
	Timestamp string `json:"timestamp"`
	// PromptSource は、発言の行が、どこから来た発言かである。入力欄からそのまま受け取った発言は typed。
	PromptSource string `json:"promptSource"`
	// SentAtMs は、発言の行が持つ、ユーザーが発言を送った時刻（UNIX 時間のミリ秒）である。古いバージョンは書かない。
	SentAtMs int64 `json:"sentAtMs"`
	Message  struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
	// ToolUseResult は、道具の結果の行に、Claude Code が発言とは別に書く結果である。形は道具ごとに違い（ファイルを書き換えた
	// 道具は差分を書く）、断られたときは文になる。
	ToolUseResult json.RawMessage `json:"toolUseResult"`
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

// writtenAt は、行を書いた時刻を返す。行が時刻を書いていないか、読めない形ならゼロ値。
func (line transcriptLine) writtenAt() time.Time {
	written, err := time.Parse(time.RFC3339Nano, line.Timestamp)
	if err != nil {
		return time.Time{}
	}
	return written
}

// parent は、この行が続く親の行の番号を返す。会話の最初の行は rootParent。行が親を書いていないか、読めない
// 形なら false。要約で縮めた境目の行は、縮める前の行から続くものとする。
func (line transcriptLine) parent() (string, bool) {
	if len(line.ParentUUID) == 0 {
		return "", false
	}
	if string(line.ParentUUID) == "null" {
		if line.LogicalParentUUID != "" {
			return line.LogicalParentUUID, true
		}
		return rootParent, true
	}
	var parent string
	if json.Unmarshal(line.ParentUUID, &parent) != nil || parent == "" {
		return "", false
	}
	return parent, true
}

// commandEcho は、Claude Code がスラッシュコマンドを書き写した行の始まりである。古いバージョンはユーザーの発言の行に、
// 新しいバージョンは type が system（subtype が local_command）の行に書く。
var commandEcho = regexp.MustCompile(`^\s*(<command-message>[^<]*</command-message>\s*)?<command-name>/`)

// isCommandEcho は、ユーザーが打ったスラッシュコマンドを Claude Code が書き写した行かを返す。
func (line transcriptLine) isCommandEcho() bool {
	switch {
	case line.Type == "system" && line.Subtype == "local_command":
		return commandEcho.MatchString(line.Content)
	case line.Type == "user" && !line.IsMeta:
		var text string
		return json.Unmarshal(line.Message.Content, &text) == nil && commandEcho.MatchString(text)
	}
	return false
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
	// queue は、Claude Code が順番を待たせている発言である。
	queue promptQueue
	// branch は、行の親子のつながりである。ユーザーが捨てた枝の項目を、最後に落とすのに使う。
	branch *conversationBranch
}

func newConversationBuilder() *conversationBuilder {
	return &conversationBuilder{toolEntries: map[string]int{}, branch: newConversationBranch()}
}

// branchEntries は、足した項目のうち、ユーザーが捨てた枝（/rewind で戻る前のターンなど）にないものを返す。
func (b *conversationBuilder) branchEntries() []Entry {
	abandoned := b.branch.abandonedOffsets()
	if len(abandoned) == 0 {
		return b.entries
	}
	kept := make([]Entry, 0, len(b.entries))
	for _, entry := range b.entries {
		if !abandoned[entry.Offset] {
			kept = append(kept, entry)
		}
	}
	return kept
}

// addLine は、記録の1行を会話に足す。読めない行と、会話でない行は足さない。
func (b *conversationBuilder) addLine(raw []byte, offset int64) {
	b.lines++
	b.offset = offset
	var line transcriptLine
	if json.Unmarshal(raw, &line) != nil {
		b.branch.forgetLast()
		return
	}
	// 補助のエージェントの会話は、ユーザーの会話ではなく、会話のつながりにも入らない。
	if line.IsSidechain {
		return
	}
	recorded := line.UUID != "" && len(line.UUID) <= maximumEntryIDBytes
	identifier := line.UUID
	// 項目の番号は画面が項目を見分けるのに使う。無い行と、番号らしくない長さの行には、行の位置から作る。
	if !recorded {
		line.UUID = "line-" + strconv.Itoa(b.lines)
	}
	prompted := b.addConversationLine(line)
	if !recorded {
		return
	}
	parent, hasParent := line.parent()
	b.branch.add(branchLine{
		id: identifier, parent: parent, hasParent: hasParent, offset: offset, prompt: prompted, command: line.isCommandEcho(),
	})
}

// skipOversizedLine は、大きすぎて読まなかった行があったことを伝える。
func (b *conversationBuilder) skipOversizedLine() {
	b.branch.forgetLast()
}

// addConversationLine は、行の中の会話の項目を足す。ユーザーが打った発言を足したかを返す。
func (b *conversationBuilder) addConversationLine(line transcriptLine) bool {
	b.settleQueue(line)
	// Claude Code が自分で足した発言と、要約で置き換えた発言は、ユーザーの会話ではない。
	if line.IsMeta || line.IsCompactSummary {
		return false
	}
	if content, ok := line.userContent(); ok {
		prompted := b.addUserContent(line, content)
		b.countWrittenLines(content, line.ToolUseResult)
		return prompted
	}
	switch line.Type {
	case "assistant":
		b.addAssistantLine(line)
	case "queue-operation":
		b.queue.change(line.Operation, queuedPrompt{content: line.Content, enqueuedAt: line.writtenAt()})
	}
	return false
}

// settleQueue は、発言の行から分かる分だけ、順番待ちを Claude Code の実物に合わせ直す。
func (b *conversationBuilder) settleQueue(line transcriptLine) {
	switch {
	case line.Type == "attachment" && line.Attachment.Type == "queued_command":
		b.queue.takePromptEnqueuedAt(line.writtenAt())
	case line.Type != "user":
	case line.SentAtMs != 0:
		b.queue.takePromptSentAt(time.UnixMilli(line.SentAtMs), line.PromptSource == "queued")
	case line.PromptSource == "typed":
		b.queue.clear()
	default:
		var text string
		if json.Unmarshal(line.Message.Content, &text) == nil {
			b.queue.takePromptWithText(text)
		}
	}
}

// addUserContent は、ユーザーの発言の行 line の中身 content を足す。発言（文か画像）を足したかを返す。
func (b *conversationBuilder) addUserContent(line transcriptLine, content json.RawMessage) bool {
	id := line.UUID
	var text string
	if json.Unmarshal(content, &text) == nil {
		return b.addUserText(id, text)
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
			b.answerQuestions(block.ToolUseID, line.ToolUseResult)
		}
	}
	if len(images) == 0 {
		return prompt >= 0
	}
	if prompt < 0 {
		b.entries = append(b.entries, Entry{ID: id + "/images", Kind: EntryPrompt, Offset: b.offset})
		prompt = len(b.entries) - 1
	}
	b.entries[prompt].Images = images
	// 画像そのものを出すので、Claude Code が入力欄で画像の代わりに出していた印は、文から外す。
	b.entries[prompt].Text = strings.TrimSpace(imageMark.ReplaceAllString(b.entries[prompt].Text, ""))
	return true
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
// その出力、! で打ったコマンド、差し込んだ注意、ほかのセッションから届いたメッセージ、作業を止めた印）。ユーザーが
// 打った < で始まる発言（HTML の貼り付けなど）はこれに当たらない。
var insertedByClaudeCode = regexp.MustCompile(`^(<(task-notification|command-(name|message|args)|local-command-(stdout|stderr|caveat)|bash-(input|stdout|stderr)|system-reminder)>|<(cross-session-message|agent-message)[ >]|\[Request interrupted by user|\[Cross-session idle notice)`)

// stopMark は、ユーザーが作業を止めたときに、Claude Code が会話に書く印である（[Request interrupted by user]、ツールの
// 実行中に止めたときは [Request interrupted by user for tool use]）。
var stopMark = regexp.MustCompile(`^\[Request interrupted by user[^\]\n]{0,40}\]$`)

// addStopMark は、text が作業を止めた印なら、印のまま、発言の項目として足す。ユーザーの言葉ではないが、どこで止めたかを
// 画面が出す。発言と別の種類にしないのは、会話の答えの形（api/openapi.yaml）を変えると、古い sshc と通じなくなる
// ためである。足したかを返す。
func (b *conversationBuilder) addStopMark(id string, text string) bool {
	mark := strings.TrimSpace(text)
	if !stopMark.MatchString(mark) {
		return false
	}
	b.entries = append(b.entries, Entry{ID: id, Kind: EntryPrompt, Offset: b.offset, Text: mark})
	return true
}

// addUserText は、ユーザーが打った発言を足す。Claude Code が差し込んだ知らせは、ユーザーの言葉ではないので足さない。
// 作業を止めた印だけは、印の項目として足す。ユーザーが打った発言を足したかを返す。
func (b *conversationBuilder) addUserText(id string, text string) bool {
	if b.addStopMark(id, text) {
		return false
	}
	prompt := promptText(text)
	if prompt == "" || !isHumanPrompt(text) {
		return false
	}
	b.entries = append(b.entries, Entry{ID: id, Kind: EntryPrompt, Offset: b.offset, Text: bounded(prompt, maximumTextBytes)})
	return true
}

func (b *conversationBuilder) addAssistantLine(line transcriptLine) {
	for index, block := range blocksOf(line.Message.Content) {
		switch block.Type {
		case "text":
			if text := strings.TrimSpace(block.Text); text != "" {
				b.entries = append(b.entries, Entry{ID: line.UUID + "/" + strconv.Itoa(index), Kind: EntryReply, Offset: b.offset, Text: bounded(text, maximumTextBytes), APIError: line.IsAPIErrorMessage})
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

// answerQuestions は、番号 toolUseID の呼び出しが問い（AskUserQuestion）のとき、その答えを入れる。
func (b *conversationBuilder) answerQuestions(toolUseID string, toolUseResult json.RawMessage) {
	if index, ok := b.toolEntries[toolUseID]; ok {
		fillAnswers(b.entries[index].Tool.Questions, toolUseResult)
	}
}

// countWrittenLines は、道具の結果の行が差分を持っていれば、その行の呼び出しの、増えた行と減った行を数え直す。
func (b *conversationBuilder) countWrittenLines(content json.RawMessage, toolUseResult json.RawMessage) {
	if len(toolUseResult) == 0 {
		return
	}
	for _, block := range blocksOf(content) {
		index, ok := b.toolEntries[block.ToolUseID]
		if !ok || block.Type != "tool_result" || block.IsError {
			continue
		}
		if change := b.entries[index].Tool.FileChange; change != nil {
			change.countWrittenLines(toolUseResult)
		}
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
