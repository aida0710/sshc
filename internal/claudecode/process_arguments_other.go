//go:build !linux && !darwin

package claudecode

import "errors"

var errProcessArgumentsUnavailable = errors.New("claudecode: this platform cannot read the arguments of another process")

// localProcessArguments は、ほかのプロセスの起動の引数を読めない OS で、読めないと答える。
func localProcessArguments(int) ([]string, error) {
	return nil, errProcessArgumentsUnavailable
}
