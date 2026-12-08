package claudecode

// processVariable は、番号 processID のプロセスが起動したときの環境変数 name の値を sysctl（kern.procargs2）で
// 読む。環境変数にはシークレットも入るので、name のもの以外は返さず、エラーにも入れない。
func processVariable(processID int, name string) (string, error) {
	started, err := readProcessStart(processID)
	if err != nil {
		return "", err
	}
	return lookupVariable(started.environment, name), nil
}
