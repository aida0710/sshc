package terminal

// ProgramConversation は、今のシェルの前面で走っている、やめたところから続けられるプログラム（Claude Code）の
// 会話の番号を返す。プログラムが走っていないか、エンジンがまだ番号を見つけていなければ ""。番号は、プログラムが
// 状態を報告してくるあいだにエンジンが探しておいたもので（program_launch_lookup.go）、ここでは探さない。
func (s *Session) ProgramConversation() string {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	app := s.programStatus.resumableApp()
	if app == "" {
		return ""
	}
	return s.launchLookup.launchOf(app).Conversation
}
