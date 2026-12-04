package terminal

// ForegroundProcesses は、シェルが前面で動かしているプロセスグループの、すべてのプロセスを返す。シェル自身が
// 前面にいるとき、接続していないとき、Process が答えられないときは false を返す。
func (s *Session) ForegroundProcesses() ([]ForegroundProcess, bool) {
	process, connected := s.connectedProcess()
	reporter, ok := process.(ForegroundGroupReporter)
	if !connected || !ok {
		return nil, false
	}
	return reporter.ForegroundProcesses()
}
