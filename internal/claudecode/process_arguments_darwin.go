package claudecode

import (
	"bytes"
	"encoding/binary"
	"errors"

	"golang.org/x/sys/unix"
)

var errUnexpectedProcessArguments = errors.New("claudecode: the arguments of the process are not in the expected form")

// processStart は、プロセスが起動したときに受け取ったもの（kern.procargs2 の答え）である。
type processStart struct {
	// arguments は、プログラムの名前のあとの引数である。
	arguments []string
	// environment は、NUL で区切った環境変数の並びである。
	environment []byte
}

// readProcessStart は、番号 processID のプロセスの起動の引数と環境変数を sysctl（kern.procargs2）で読む。どちらにも
// シークレットが入りうるので、エラーには入れない。
func readProcessStart(processID int) (processStart, error) {
	raw, err := unix.SysctlRaw("kern.procargs2", processID)
	if err != nil {
		return processStart{}, err
	}
	return splitProcessStart(raw)
}

// localProcessArguments は、このマシンのプロセス id の起動の引数を読む。
func localProcessArguments(id int) ([]string, error) {
	started, err := readProcessStart(id)
	if err != nil {
		return nil, err
	}
	return started.arguments, nil
}

// splitProcessStart は、kern.procargs2 の答えを分ける。答えは、引数の数（int32）、実行ファイルの場所、NUL の詰め物、
// 引数（1つ目はプログラムの名前）、環境変数の順に並び、文字列はそれぞれ NUL で終わる。
func splitProcessStart(raw []byte) (processStart, error) {
	if len(raw) < 4 {
		return processStart{}, errUnexpectedProcessArguments
	}
	count := int(binary.NativeEndian.Uint32(raw[:4]))
	executable := bytes.IndexByte(raw[4:], 0)
	if executable < 0 {
		return processStart{}, errUnexpectedProcessArguments
	}
	rest := bytes.TrimLeft(raw[4+executable:], "\x00")
	words := make([]string, 0, count)
	for range count {
		end := bytes.IndexByte(rest, 0)
		if end < 0 {
			return processStart{}, errUnexpectedProcessArguments
		}
		words = append(words, string(rest[:end]))
		rest = rest[end+1:]
	}
	started := processStart{environment: rest}
	if len(words) > 1 {
		started.arguments = words[1:]
	}
	return started, nil
}
