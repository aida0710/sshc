package claudecode

import (
	"encoding/json"
	"strings"
)

// FileChange は、道具の呼び出しが書き換えるファイルである。
type FileChange struct {
	// Path は、道具に渡したファイルの場所である。
	Path string
	// Lines は、増える行と減る行の数である。数えられない道具（NotebookEdit）では nil。
	Lines *ChangedLines
}

// ChangedLines は、ファイルの増えた行と減った行の数である。画面に出す差分（ToolCall.Detail）は長いと途中で切るので、
// 切る前に数えておく。
type ChangedLines struct {
	Added   int
	Removed int
}

// maximumFilePathBytes は、書き換えるファイルの場所として返す長さの上限である（Linux の PATH_MAX）。
const maximumFilePathBytes = 4096

// describeFileChange は、道具の入力から、書き換えるファイルと行の数を読む。ファイルを書き換える道具でなければ nil。
// Write は、すでにあるファイルを置き換えるときも、入力には新しい中身しか無い。減る行は、結果が届いたときに
// 分かる（countWrittenLines）。
func describeFileChange(name string, input map[string]json.RawMessage) *FileChange {
	change := &FileChange{Path: stringInput(input, "file_path")}
	switch name {
	case "Edit":
		lines := replacedLines(stringInput(input, "old_string"), stringInput(input, "new_string"))
		change.Lines = &lines
	case "MultiEdit":
		change.Lines = multipleReplacedLines(input["edits"])
	case "Write":
		change.Lines = &ChangedLines{Added: lineCount(stringInput(input, "content"))}
	case "NotebookEdit":
		change.Path = stringInput(input, "notebook_path")
	default:
		return nil
	}
	if change.Path == "" || len(change.Path) > maximumFilePathBytes {
		return nil
	}
	return change
}

func multipleReplacedLines(rawEdits json.RawMessage) *ChangedLines {
	var edits []struct {
		Before string `json:"old_string"`
		After  string `json:"new_string"`
	}
	if json.Unmarshal(rawEdits, &edits) != nil {
		return nil
	}
	total := ChangedLines{}
	for _, edit := range edits {
		replaced := replacedLines(edit.Before, edit.After)
		total.Added += replaced.Added
		total.Removed += replaced.Removed
	}
	return &total
}

func replacedLines(before string, after string) ChangedLines {
	// 空の文字を置き換えるのは、新しいファイルを作るか、書き足すときである。空の行を減らすわけではない。
	if before == "" {
		return ChangedLines{Added: lineCount(after)}
	}
	return markedLines(strings.Split(replacementDiff(before, after), "\n"))
}

// markedLines は、差分の行のうち、"+" で始まる行と "-" で始まる行を数える。
func markedLines(lines []string) ChangedLines {
	marked := ChangedLines{}
	for _, line := range lines {
		switch {
		case strings.HasPrefix(line, "+"):
			marked.Added++
		case strings.HasPrefix(line, "-"):
			marked.Removed++
		}
	}
	return marked
}

func lineCount(text string) int {
	if text == "" {
		return 0
	}
	return strings.Count(strings.TrimSuffix(text, "\n"), "\n") + 1
}

// countWrittenLines は、書き換えたあとに Claude Code が記録した差分から、行の数を数え直す。同じ文字をファイルの
// あちこちで置き換えたとき（replace_all）と、すでにあるファイルを Write で置き換えたときは、入力からは数えられない。
// 新しいファイルを作ったときの差分は空なので、入力から数えた数のままにする。
func (change *FileChange) countWrittenLines(rawResult json.RawMessage) {
	var result struct {
		Type     string `json:"type"`
		FilePath string `json:"filePath"`
		Patch    []struct {
			Lines []string `json:"lines"`
		} `json:"structuredPatch"`
	}
	if json.Unmarshal(rawResult, &result) != nil || result.FilePath != change.Path || result.Patch == nil || result.Type == "create" {
		return
	}
	total := ChangedLines{}
	for _, hunk := range result.Patch {
		written := markedLines(hunk.Lines)
		total.Added += written.Added
		total.Removed += written.Removed
	}
	change.Lines = &total
}
