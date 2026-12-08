package claudecode

// localProcessArguments は、このマシンのプロセス id の起動の引数を /proc から読む。
func localProcessArguments(id int) ([]string, error) {
	return readProcCommandLine(LocalFiles{}, id)
}
