package claudecode

import (
	"bytes"
	"encoding/binary"
	"errors"

	"golang.org/x/sys/unix"
)

var errUnexpectedProcessArguments = errors.New("claudecode: the arguments of the process are not in the expected form")

// processVariable は、番号 processID のプロセスが起動したときの環境変数 name の値を sysctl（kern.procargs2）で
// 読む。環境変数にはシークレットも入るので、name のもの以外は返さず、エラーにも入れない。
func processVariable(processID int, name string) (string, error) {
	arguments, err := unix.SysctlRaw("kern.procargs2", processID)
	if err != nil {
		return "", err
	}
	environment, err := environmentOfProcessArguments(arguments)
	if err != nil {
		return "", err
	}
	return lookupVariable(environment, name), nil
}

// environmentOfProcessArguments は、kern.procargs2 の答えから、環境変数が並ぶ部分を取り出す。答えは、引数の数
// （int32）、実行ファイルの場所、NUL の詰め物、引数、環境変数の順に並び、文字列はそれぞれ NUL で終わる。
func environmentOfProcessArguments(arguments []byte) ([]byte, error) {
	if len(arguments) < 4 {
		return nil, errUnexpectedProcessArguments
	}
	count := int(binary.NativeEndian.Uint32(arguments[:4]))
	executable := bytes.IndexByte(arguments[4:], 0)
	if executable < 0 {
		return nil, errUnexpectedProcessArguments
	}
	rest := bytes.TrimLeft(arguments[4+executable:], "\x00")
	for range count {
		end := bytes.IndexByte(rest, 0)
		if end < 0 {
			return nil, errUnexpectedProcessArguments
		}
		rest = rest[end+1:]
	}
	return rest, nil
}
