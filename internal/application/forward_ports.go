package application

import (
	"cmp"
	"strings"

	"sshc/internal/config"
	"sshc/internal/sshclient"
)

// RepeatedForwardPortError は、編集した転送が、同じ接続先のほかの転送と同じポートで待ち受けることを報告する。両方を
// 保存すると、接続したときに、後から開く転送が必ず失敗する。
type RepeatedForwardPortError struct {
	Port string
	// Keyword と Line は、もう1つの転送のキーワードと、編集する前のファイルでの行番号である。同じ編集で足した転送は
	// まだ行が無いので、Line は 0 である。
	Keyword string
	Line    int
}

func (e *RepeatedForwardPortError) Error() string {
	return "another " + e.Keyword + " already listens on port " + e.Port
}

// writtenForward は、Host ブロックに書く転送1つである。
type writtenForward struct {
	spec    sshclient.ForwardSpec
	keyword string
	// line は、編集する前のファイルでの行番号である。足した転送では 0。
	line int
	// edited は、この編集で足したか、値を変えた転送かである。
	edited bool
}

// refuseRepeatedForwardPort は、edits が足すか変える転送の待ち受けが、ほかの転送と重なるときに断る。前から重なっている
// 転送は、関係の無い編集まで保存できなくなるので断らない。テキストで編集した保存は、OpenSSH では重ならない待ち受け
// （アドレスが違うもの）を書けるように、ここを通さない。
func refuseRepeatedForwardPort(file *config.File, block config.Block, edits []FieldEdit) error {
	forwards := forwardsAfterEdits(file, block, edits)
	for index, forward := range forwards {
		if !forward.edited {
			continue
		}
		for otherIndex, other := range forwards {
			if otherIndex != index && forward.spec.SharesListener(other.spec) {
				return &RepeatedForwardPortError{Port: forward.spec.ListenPort, Keyword: other.keyword, Line: other.line}
			}
		}
	}
	return nil
}

// forwardsAfterEdits は、edits を当てたあとの block に残る転送を返す。読めない値の転送は開かないので、含めない。
func forwardsAfterEdits(file *config.File, block config.Block, edits []FieldEdit) []writtenForward {
	var forwards []writtenForward
	keep := func(keyword string, values []string, written writtenForward) {
		spec, err := sshclient.ParseForward(keyword, strings.Join(values, " "))
		if err != nil {
			return
		}
		written.spec, written.keyword = spec, keyword
		forwards = append(forwards, written)
	}

	editedLines := make(map[int]FieldEdit, len(edits))
	for _, edit := range edits {
		if edit.Action != ActionAdd {
			editedLines[edit.Line] = edit
		}
	}
	for index := block.Start; index < block.End && index < len(file.Lines); index++ {
		line := file.Lines[index]
		if line.Kind != config.LineDirective {
			continue
		}
		edit, edited := editedLines[index+1]
		switch {
		case !edited:
			keep(line.Keyword, line.Values(), writtenForward{line: index + 1})
		case edit.Action == ActionSet:
			keep(cmp.Or(edit.Keyword, line.Keyword), edit.Values, writtenForward{line: index + 1, edited: true})
		}
	}
	for _, edit := range edits {
		if edit.Action == ActionAdd {
			keep(edit.Keyword, edit.Values, writtenForward{edited: true})
		}
	}
	return forwards
}
