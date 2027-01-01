package claudecode

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"io/fs"
	"strconv"
)

// EntryKind は、会話の1項目が何であるかである。
type EntryKind string

const (
	EntryPrompt EntryKind = "prompt"
	EntryReply  EntryKind = "reply"
	EntryTool   EntryKind = "tool"
)

// ToolState は、道具の呼び出しがどこまで進んだかである。
type ToolState string

const (
	// ToolPending は、結果がまだ記録に無いことを表す。許可を待っているあいだもこれである。
	ToolPending  ToolState = "pending"
	ToolFinished ToolState = "finished"
	ToolErrored  ToolState = "errored"
)

// DetailKind は、道具の入力をどう描くかである。
type DetailKind string

const (
	DetailPlain DetailKind = "plain"
	// DetailDiff の行は、変わらない行が " "、消す行が "-"、足す行が "+" で始まる。
	DetailDiff DetailKind = "diff"
)

// Entry は、会話の1項目である。ユーザーの発言（prompt）、Claude の発言（reply）、道具の呼び出しのどれかになる。
// ユーザーが作業を止めた所には、Claude Code が書いた印（[Request interrupted by user] など）を Text にした prompt が入る。
type Entry struct {
	ID   string
	Kind EntryKind
	// Offset は、この項目が書かれた行の、記録の中の位置（バイト）である。
	Offset int64
	// Text は発言である。Claude の発言は Markdown で書かれている。
	Text string
	// APIError は、Claude の発言が、Claude のものではなく、Claude Code が API のエラーを知らせる文かである。
	APIError bool
	Tool     *ToolCall
	// Images は、発言に付けた画像と、道具の結果に入っていた画像である。中身は ReadImage で読む。
	Images []Image
}

// ToolCall は、道具の呼び出し1回と、その結果である。
type ToolCall struct {
	Name string
	// Summary は、何に対する呼び出しかを1行で言う（コマンド、ファイルの場所、検索の語）。
	Summary string
	// Detail は、開いたときに見せる入力である。無ければ ""。
	Detail     string
	DetailKind DetailKind
	Output     string
	State      ToolState
	// Plan は、計画を出して、進めてよいかをユーザーに聞く呼び出し（ExitPlanMode）のとき、その計画である。Markdown で
	// 書かれている。それ以外は ""。
	Plan string
	// Questions は、道具がユーザーに選択肢から選んでもらう問い（AskUserQuestion）のとき、その問いである。
	// 画面に出る順に並ぶ。それ以外は nil。
	Questions []Question
	// FileChange は、道具がファイルを書き換えるもののとき、そのファイルである。それ以外は nil。
	FileChange *FileChange
}

// Image は、会話の項目に付いた画像1枚である。中身は記録の行の中にあり、大きいので項目には入れない。
type Image struct {
	// ID は、記録の中の画像の場所である（行の位置と、行の中のブロックの番号）。ReadImage に渡す。
	ID        string
	MediaType string
}

// Question は、Claude がユーザーに尋ねる問い1つと、その選択肢である。選択肢は画面に出る順に並ぶ。
type Question struct {
	Text    string
	Options []string
	// OptionDescriptions は、選択肢の下に出す説明である。Options と同じ順に並び、説明の無い選択肢は ""。どの選択肢にも
	// 説明が無ければ nil。
	OptionDescriptions []string
	// MultiSelect は、選択肢をいくつも選べる問いかである。
	MultiSelect bool
	// Answer は、ユーザーが答えたあとの、その答えである（選んだ選択肢か、打った文。いくつも選んだときは、Claude Code が
	// カンマでつなぐ）。答える前と、答えずに断ったときは ""。
	Answer string
}

// Conversation は、会話の記録のひと続きの部分である。
type Conversation struct {
	// Revision は、記録が同じあいだ変わらない。
	Revision string
	Entries  []Entry
	// Earlier は、Entries より前の発言が記録にあるかである。
	Earlier bool
	// Start は、Entries の最初の項目が書かれた、記録の中の位置（バイト）である。Entries が空なら、読んだ部分の
	// 始まりの位置である。それより前を読むとき（ReadEarlier）に渡す。
	Start int64
	// Queued は、Claude Code が作業しているあいだにユーザーが送り、順番を待っている発言である。送った順に並ぶ。
	// 記録の終わりの部分（ReadConversation）にだけ入る。
	Queued []string
}

const (
	// maximumTranscriptTailBytes は、記録の終わりから読む大きさである。記録は数十 MiB になるので、全部は
	// 読まない。画面を何枚もさかのぼれるだけの量にする。
	maximumTranscriptTailBytes = 4 << 20
	// maximumWidenedBytes は、読んだ所に会話の項目が1つも無いときに、前へ広げて読む大きさの上限である。読み飛ばす
	// 大きい行がいくつか続いても項目に届く長さにし、記録をまるごとメモリに読み込むことは避ける。
	maximumWidenedBytes = 64 << 20
	// maximumEntries は、返す項目の数の上限である。ブラウザが1度に描く量を抑える。
	maximumEntries = 300
	// maximumConversationBytes は、返す項目の文字を合わせた大きさの上限である。超える分は古い項目から落とす。
	// 画面は数秒ごとに受け取り、リモートセッションでは SSH の上を通るので、1回の答えを抑える。
	maximumConversationBytes = 1 << 20
	// maximumLineBytes は、記録の1行として読む大きさの上限である。画像を含む行は数 MiB になる（Claude Code は
	// 画像を縮めてから記録に入れる）。API とのやり取りをまるごと写した行はこれを超えるので、読み飛ばす。
	maximumLineBytes = 8 << 20
)

// Revision は、記録の今の Revision を返す。記録を読まずに、変わったかを確かめるのに使う。
func (t Transcript) Revision() (string, error) {
	info, err := t.files.Stat(t.path)
	if err != nil {
		return "", errors.Join(ErrNoTranscript, err)
	}
	return revisionOf(info), nil
}

// revisionOf は、大きさと書き換えた時刻から Revision を作る。記録は追記だけなので、大きさが同じなら中身も同じである。
func revisionOf(info fs.FileInfo) string {
	return strconv.FormatInt(info.Size(), 36) + "-" + strconv.FormatInt(info.ModTime().UnixNano(), 36)
}

// ReadConversation は、記録の終わりの部分を会話として読む。
func (t Transcript) ReadConversation() (Conversation, error) {
	return t.readWindow(endOfTranscript)
}

// ReadEarlier は、記録のうち、位置 before より前の部分を会話として読む。before には、前に読んだ Conversation の
// Start を渡す。
//
// 結果が before より後ろにある道具の呼び出しは、終わったものとして返す。続きの部分は、画面がすでに持っている。
func (t Transcript) ReadEarlier(before int64) (Conversation, error) {
	if before <= 0 {
		return Conversation{}, ErrNoTranscript
	}
	conversation, err := t.readWindow(before)
	if err != nil {
		return Conversation{}, err
	}
	for _, entry := range conversation.Entries {
		if entry.Tool != nil && entry.Tool.State == ToolPending {
			entry.Tool.State = ToolFinished
		}
	}
	conversation.Queued = nil
	return conversation, nil
}

// endOfTranscript は、readWindow に、記録の終わりまでを読ませる。
const endOfTranscript = -1

// readWindow は、記録の位置 end（endOfTranscript なら終わり）より前の、maximumTranscriptTailBytes までを読む。画像を
// 含む行は、1行でそれを超えることがある。会話の項目が1つも無ければ、見つかるか、記録の先頭か maximumWidenedBytes に
// 届くまで、読む所を前へ倍に広げる。
//
// Earlier が true なら、Start は必ず end より前にある。続けて ReadEarlier を呼べば、記録の先頭まで進む。
func (t Transcript) readWindow(end int64) (Conversation, error) {
	info, err := t.files.Stat(t.path)
	if err != nil {
		return Conversation{}, errors.Join(ErrNoTranscript, err)
	}
	if end == endOfTranscript || end > info.Size() {
		end = info.Size()
	}
	start := end
	var window []byte
	for size := int64(maximumTranscriptTailBytes); ; size *= 2 {
		widenedStart := max(end-size, 0)
		// SSH の接続先の記録では往復が要るので、前に読んだ所は読み直さない。
		widened, err := t.readRange(widenedStart, start)
		if err != nil {
			return Conversation{}, errors.Join(ErrNoTranscript, err)
		}
		// 足りなければ、読んでいるあいだに記録が縮んだので、前に読んだ後ろの部分はもう無い。
		if int64(len(widened)) == start-widenedStart {
			widened = append(widened, window...)
		}
		window, start = widened, widenedStart
		conversation, err := conversationIn(window, start)
		if err != nil {
			return Conversation{}, err
		}
		if len(conversation.Entries) > 0 || start == 0 || size >= maximumWidenedBytes {
			conversation.Revision = revisionOf(info)
			return conversation, nil
		}
	}
}

// conversationIn は、記録の位置 start から読んだ window を会話にする。Revision は入れない。
func conversationIn(window []byte, start int64) (Conversation, error) {
	reader := bufio.NewReaderSize(bytes.NewReader(window), 64<<10)
	position := start
	if start > 0 {
		// 途中から読み始めた行は欠けているので捨てる。
		skipped, err := skipLine(reader)
		if err != nil {
			return Conversation{}, err
		}
		position += skipped
	}
	firstLine := position
	builder := newConversationBuilder()
	for {
		line, read, oversized, err := readLine(reader)
		if oversized {
			builder.skipOversizedLine()
		} else if len(bytes.TrimSpace(line)) > 0 {
			builder.addLine(line, position)
		}
		position += read
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return Conversation{}, err
		}
	}
	entries := builder.branchEntries()
	earlier := start > 0
	if len(entries) > maximumEntries {
		entries = entries[len(entries)-maximumEntries:]
		earlier = true
	}
	if kept := newestWithin(entries, maximumConversationBytes); len(kept) < len(entries) {
		entries = kept
		earlier = true
	}
	// 会話の項目が1つも無い部分でも、それより前へ進めるように、最初の行の位置を返す。1行の途中しか無い部分では、
	// 最初の行の位置が部分の終わりになって進まないので、部分の先頭を返す。
	conversationStart := firstLine
	if len(entries) > 0 {
		conversationStart = entries[0].Offset
	} else if firstLine == position {
		conversationStart = start
	}
	return Conversation{Entries: entries, Earlier: earlier, Start: conversationStart, Queued: builder.queue.humanPrompts()}, nil
}

// readRange は、記録の位置 start から end の手前までを読む。SFTP で読むときに往復を重ねられるように、1度に
// 読む。記録が end より短ければ、終わりまでを返す。
func (t Transcript) readRange(start, end int64) ([]byte, error) {
	reader, err := t.files.OpenAt(t.path, start)
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	contents := make([]byte, end-start)
	read, err := io.ReadFull(reader, contents)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return nil, err
	}
	return contents[:read], nil
}

// newestWithin は、entries の終わりから、文字を合わせて limit バイトに収まる分を返す。いちばん新しい項目は、
// それだけで超えていても返す。
func newestWithin(entries []Entry, limit int) []Entry {
	total := 0
	for index := len(entries) - 1; index >= 0; index-- {
		total += entrySize(entries[index])
		if total > limit && index < len(entries)-1 {
			return entries[index+1:]
		}
	}
	return entries
}

func entrySize(entry Entry) int {
	if entry.Tool == nil {
		return len(entry.Text)
	}
	return len(entry.Tool.Summary) + len(entry.Tool.Detail) + len(entry.Tool.Output) + len(entry.Tool.Plan)
}

// skipLine は、次の改行までを読み捨て、読み捨てたバイト数を返す。
func skipLine(reader *bufio.Reader) (int64, error) {
	var skipped int64
	for {
		part, err := reader.ReadSlice('\n')
		skipped += int64(len(part))
		if errors.Is(err, bufio.ErrBufferFull) {
			continue
		}
		if errors.Is(err, io.EOF) {
			return skipped, nil
		}
		return skipped, err
	}
}

// readLine は、次の1行と、読んだバイト数を返す。maximumLineBytes を超える行は、読み飛ばして空で返し、oversized を
// true にする。
func readLine(reader *bufio.Reader) (line []byte, read int64, oversized bool, err error) {
	for {
		part, readErr := reader.ReadSlice('\n')
		read += int64(len(part))
		if !oversized {
			line = append(line, part...)
			if len(line) > maximumLineBytes {
				line, oversized = nil, true
			}
		}
		if errors.Is(readErr, bufio.ErrBufferFull) {
			continue
		}
		return line, read, oversized, readErr
	}
}
