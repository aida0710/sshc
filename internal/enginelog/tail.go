package enginelog

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"strings"

	"sshc/internal/privatefile"
)

// TailLines is enough startup context for a CLI failure without flooding the terminal.
const TailLines = 20

// tailBytes also bounds diagnostics when a process writes a single very long line.
const tailBytes = 64 << 10

// recentBytes は、Recent が1つのファイルから読む上限である。切り替えは起動のときだけなので、ログは MaximumSize を
// 超えて伸びる。ふつうの行（約150バイト）なら、10万行がこの中に収まる。
const recentBytes = 32 << 20

// Tail は、path の最後の TailLines 行を返す。
func Tail(path string) (string, error) {
	lines, err := lastLines(path, tailSize{lines: TailLines, bytes: tailBytes})
	return strings.Join(lines, "\n"), err
}

// Recent は、engine のログの最後の count 行を、古い順に返す。ログは起動のときに切り替わり、直後は数行しか無いので、
// 足りない分は前のログの末尾から足す。どちらのログも無ければ、fs.ErrNotExist を返す。
func Recent(stateDir string, count int) ([]string, error) {
	current, err := lastLines(Path(stateDir), tailSize{lines: count, bytes: recentBytes})
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	if len(current) == count && err == nil {
		return current, nil
	}
	previous, previousErr := lastLines(Path(stateDir)+rotatedSuffix, tailSize{lines: count - len(current), bytes: recentBytes})
	if errors.Is(previousErr, fs.ErrNotExist) {
		return current, err
	}
	return append(previous, current...), previousErr
}

// tailSize は、ファイルの末尾から読む行の数と、バイト数の上限である。
type tailSize struct {
	lines int
	bytes int64
}

// lastLines は、path の最後の行を古い順に返す。末尾から、行が足りるまで読む範囲を倍に広げる。上限まで広げても
// 足りなければ、読めた分を返す。そのときの最初の行は、途中から始まることがある。
func lastLines(path string, limit tailSize) ([]string, error) {
	file, err := privatefile.OpenRead(path)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	longest := min(info.Size(), limit.bytes)
	for length := min(longest, tailBytes); ; length = min(longest, 2*length) {
		lines, err := linesAtEnd(file, info.Size()-length, length)
		if err != nil {
			return nil, err
		}
		// 範囲の先頭の行は途中から始まることがあるので、1行多く読めるまで広げる。
		if len(lines) > limit.lines || length == longest {
			return lines[max(0, len(lines)-limit.lines):], nil
		}
	}
}

func linesAtEnd(file *os.File, start, length int64) ([]string, error) {
	contents, err := io.ReadAll(io.NewSectionReader(file, start, length))
	if err != nil || len(contents) == 0 {
		return nil, err
	}
	return strings.Split(string(bytes.TrimSuffix(contents, []byte("\n"))), "\n"), nil
}
