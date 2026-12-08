package claudecode

import (
	"errors"
	"io"
	"path"
	"strconv"
	"strings"
)

// maximumProcessArgumentsBytes は、プロセスの起動の引数として読む大きさの上限である。Linux が新しいプログラムに渡せる
// 引数と環境変数は、合わせて既定で 2 MiB までである。
const maximumProcessArgumentsBytes = 2 << 20

var errProcessArgumentsTooLarge = errors.New("claudecode: the arguments of the process are larger than expected")

// commandLineArguments は、Linux の /proc/<pid>/cmdline の中身（NUL で終わる語の並び）から、プログラムの名前のあとの
// 引数を返す。
func commandLineArguments(contents []byte) []string {
	words := strings.Split(strings.TrimSuffix(string(contents), "\x00"), "\x00")
	if len(words) <= 1 {
		return nil
	}
	return words[1:]
}

// readProcCommandLine は、files の /proc から、プロセス id の起動の引数を読む。/proc のファイルは大きさが 0 と言う
// ので、大きさは見ずに、上限まで読む。中身にはシークレットが入りうるので、エラーには入れない。
func readProcCommandLine(files Files, id int) ([]string, error) {
	reader, err := files.OpenAt(path.Join(procDirectory, strconv.Itoa(id), "cmdline"), 0)
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	contents, err := io.ReadAll(io.LimitReader(reader, maximumProcessArgumentsBytes+1))
	if err != nil {
		return nil, err
	}
	if len(contents) > maximumProcessArgumentsBytes {
		return nil, errProcessArgumentsTooLarge
	}
	return commandLineArguments(contents), nil
}

// resumptionOf は、会話の記録 transcript を書いている Claude Code を、同じ会話で起動し直すのに要るものである。
// arguments を読めなかったとき（argumentsErr）は、フラグを付け直さずに会話だけを続ける。対話をしない起動
// （claude -p）は続ける画面が無いので、何も返さない。
func resumptionOf(transcript Transcript, arguments []string, argumentsErr error) Resumption {
	if argumentsErr != nil {
		return Resumption{Conversation: transcript.conversationID()}
	}
	if isPrintRun(arguments) {
		return Resumption{}
	}
	return Resumption{Conversation: transcript.conversationID(), Flags: ResumeFlags(arguments)}
}
