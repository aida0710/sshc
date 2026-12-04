package claudecode

import (
	"errors"
	"io"
	"os"
	"strconv"
)

// maximumProcessEnvironmentBytes は、プロセスの環境変数として読む大きさの上限である。Linux が新しいプログラムに
// 渡せる引数と環境変数は、合わせて既定で 2 MiB までである。
const maximumProcessEnvironmentBytes = 2 << 20

var errProcessEnvironmentTooLarge = errors.New("claudecode: the environment of the process is larger than expected")

// processVariable は、番号 processID のプロセスが起動したときの環境変数 name の値を /proc から読む。
// 環境変数にはシークレットも入るので、name のもの以外は返さず、エラーにも入れない。
func processVariable(processID int, name string) (string, error) {
	// /proc の environ は大きさが 0 と見えるので、stat で大きさを確かめず、上限まで読む。
	file, err := os.Open("/proc/" + strconv.Itoa(processID) + "/environ")
	if err != nil {
		return "", err
	}
	defer file.Close()
	environment, err := io.ReadAll(io.LimitReader(file, maximumProcessEnvironmentBytes+1))
	if err != nil {
		return "", err
	}
	if len(environment) > maximumProcessEnvironmentBytes {
		return "", errProcessEnvironmentTooLarge
	}
	return lookupVariable(environment, name), nil
}
