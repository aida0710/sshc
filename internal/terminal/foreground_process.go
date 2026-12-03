package terminal

// ForegroundProcess は、シェルが前面で動かしているプログラムのプロセスの番号を返す。シェル自身が前面に
// いるとき、接続していないとき、Process が答えられないときは false を返す。
func (s *Session) ForegroundProcess() (int, bool) {
	program, ok := s.foregroundProgram()
	return program.Group, ok
}
