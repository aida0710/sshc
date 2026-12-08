package claudecode

import "golang.org/x/sys/unix"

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
