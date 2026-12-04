//go:build !linux && !darwin

package claudecode

import "errors"

var errProcessEnvironmentUnavailable = errors.New("claudecode: this platform cannot read the environment of another process")

// processVariable は、ほかのプロセスの環境変数を読めない OS で、読めないと答える。
func processVariable(int, string) (string, error) {
	return "", errProcessEnvironmentUnavailable
}
