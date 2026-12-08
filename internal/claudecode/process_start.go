package claudecode

import (
	"bytes"
	"encoding/binary"
	"errors"
)

// macOS の sysctl（kern.procargs2）の答えを読む。読むのは macOS だけだが、形の読み取りは OS によらないので、どの OS
// でも試せるように分けた。

var errUnexpectedProcessArguments = errors.New("claudecode: the arguments of the process are not in the expected form")

// processStart は、プロセスが起動したときに受け取ったもの（kern.procargs2 の答え）である。
type processStart struct {
	// arguments は、プログラムの名前のあとの引数である。
	arguments []string
	// environment は、NUL で区切った環境変数の並びである。
	environment []byte
}

// splitProcessStart は、kern.procargs2 の答えを分ける。答えは、引数の数（int32）、実行ファイルの場所、NUL の詰め物、
// 引数（1つ目はプログラムの名前）、環境変数の順に並び、文字列はそれぞれ NUL で終わる。引数の数は答えに書かれた
// ものなので、それで領域を取らず、実際に読めた語だけを持つ。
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
	var words []string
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
