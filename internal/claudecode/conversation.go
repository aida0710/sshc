package claudecode

import (
	"bufio"
	"bytes"
	"errors"
	"io"
	"os"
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
type Entry struct {
	ID   string
	Kind EntryKind
	// Text は発言である。Claude の発言は Markdown で書かれている。
	Text string
	Tool *ToolCall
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
	// Question は、道具がユーザーに選択肢を1つ選んでもらう問いのとき、その問いである。それ以外は nil。
	Question *Question
}

// Question は、Claude がユーザーに尋ねる問い1つと、その選択肢である。選択肢は画面に出る順に並ぶ。
type Question struct {
	Text    string
	Options []string
}

// Conversation は、会話の記録の終わりの部分である。
type Conversation struct {
	// Revision は、記録が同じあいだ変わらない。
	Revision string
	Entries  []Entry
	// Earlier は、Entries より前の発言が記録にあるかである。
	Earlier bool
	// Model、Effort、PermissionMode は、読んだ範囲で最後に記録されたものである。分からなければ ""。
	// Claude Code の言い方のまま（claude-fable-5-2、medium、acceptEdits）で返す。
	Model          string
	Effort         string
	PermissionMode string
}

const (
	// maximumTranscriptTailBytes は、記録の終わりから読む大きさである。記録は数十 MiB になるので、全部は
	// 読まない。画面を何枚もさかのぼれるだけの量にする。
	maximumTranscriptTailBytes = 4 << 20
	// maximumEntries は、返す項目の数の上限である。ブラウザが1度に描く量を抑える。
	maximumEntries = 300
	// maximumConversationBytes は、返す項目の文字を合わせた大きさの上限である。超える分は古い項目から落とす。
	// 画面は数秒ごとに受け取り、リモートセッションでは SSH の上を通るので、1回の答えを抑える。
	maximumConversationBytes = 1 << 20
	// maximumLineBytes は、記録の1行として読む大きさの上限である。画像を含む行はこれを超えるので読み飛ばす。
	maximumLineBytes = 2 << 20
)

// Revision は、場所 path の記録の今の Revision を返す。記録を読まずに、変わったかを確かめるのに使う。
func Revision(path string) (string, error) {
	info, err := os.Stat(path)
	if err != nil {
		return "", errors.Join(ErrNoTranscript, err)
	}
	return revisionOf(info), nil
}

// revisionOf は、大きさと書き換えた時刻から Revision を作る。記録は追記だけなので、大きさが同じなら中身も同じである。
func revisionOf(info os.FileInfo) string {
	return strconv.FormatInt(info.Size(), 36) + "-" + strconv.FormatInt(info.ModTime().UnixNano(), 36)
}

// ReadConversation は、場所 path の記録の終わりの部分を会話として読む。
func ReadConversation(path string) (Conversation, error) {
	file, err := os.Open(path)
	if err != nil {
		return Conversation{}, errors.Join(ErrNoTranscript, err)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return Conversation{}, errors.Join(ErrNoTranscript, err)
	}
	start := max(info.Size()-maximumTranscriptTailBytes, 0)
	if _, err := file.Seek(start, io.SeekStart); err != nil {
		return Conversation{}, err
	}
	reader := bufio.NewReaderSize(io.LimitReader(file, info.Size()-start), 64<<10)
	if start > 0 {
		// 途中から読み始めた行は欠けているので捨てる。
		if err := skipLine(reader); err != nil {
			return Conversation{}, err
		}
	}
	builder := newConversationBuilder()
	for {
		line, err := readLine(reader)
		if len(bytes.TrimSpace(line)) > 0 {
			builder.addLine(line)
		}
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return Conversation{}, err
		}
	}
	entries := builder.entries
	earlier := start > 0
	if len(entries) > maximumEntries {
		entries = entries[len(entries)-maximumEntries:]
		earlier = true
	}
	if kept := newestWithin(entries, maximumConversationBytes); len(kept) < len(entries) {
		entries = kept
		earlier = true
	}
	return Conversation{
		Revision: revisionOf(info), Entries: entries, Earlier: earlier,
		Model: builder.model, Effort: builder.effort, PermissionMode: builder.permissionMode,
	}, nil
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
	return len(entry.Tool.Summary) + len(entry.Tool.Detail) + len(entry.Tool.Output)
}

func skipLine(reader *bufio.Reader) error {
	for {
		_, err := reader.ReadSlice('\n')
		if errors.Is(err, bufio.ErrBufferFull) {
			continue
		}
		if errors.Is(err, io.EOF) {
			return nil
		}
		return err
	}
}

// readLine は、次の1行を返す。maximumLineBytes を超える行は、読み飛ばして空で返す。
func readLine(reader *bufio.Reader) ([]byte, error) {
	var line []byte
	oversized := false
	for {
		part, err := reader.ReadSlice('\n')
		if !oversized {
			line = append(line, part...)
			if len(line) > maximumLineBytes {
				line, oversized = nil, true
			}
		}
		if errors.Is(err, bufio.ErrBufferFull) {
			continue
		}
		return line, err
	}
}
