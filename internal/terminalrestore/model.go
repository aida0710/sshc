// Package terminalrestore keeps the terminal sessions that were open when the
// engine stopped, so the next engine can offer to open them again: after an
// update, a restart of the machine or a manual stop, and after an engine that
// was ended without stopping (a phone's system closing the app, a crash), from
// the record the engine keeps up to date while it runs. Sessions themselves live
// only in the engine's memory; what is kept is how to open each one again.
//
// The record belongs to this machine's engine and never travels with sync. It
// holds connection names and directories, never secrets.
package terminalrestore

import (
	"errors"
	"strings"

	"sshc/internal/terminal"
	"sshc/internal/terminalworkspace"
	"sshc/internal/validate"
)

const (
	SchemaVersion = 1
	PathRelative  = "sshc/terminal-sessions.json"
	// MaxSessions bounds what one record may hold. It is far above what a
	// person keeps open, so it only stops a damaged file from growing.
	MaxSessions = 256
	// maxTextBytes bounds every stored string; cwd has the same bound in the API.
	maxTextBytes = 4096
)

var ErrInvalidDocument = errors.New("the saved terminal sessions are invalid")

// Session is how to open one session again.
type Session struct {
	Kind         terminal.Kind `json:"kind"`
	Alias        string        `json:"alias,omitempty"`
	ShellProfile string        `json:"shellProfile,omitempty"`
	Workspace    string        `json:"workspace"`
	PinnedTitle  string        `json:"pinnedTitle,omitempty"`
	// WorkingDirectory is absolute, or under the remote home (`~/src`) for SSH.
	WorkingDirectory string `json:"workingDirectory,omitempty"`
	// HomeDirectory は、SSH のセッションの接続先のホームフォルダである。開き直しの確認で作業フォルダを ~ で始めて
	// 出すのに使う（ShownDirectory）。接続先の前面を読む前に記録したときは無い。ローカルのシェルには書かない。
	HomeDirectory string `json:"homeDirectory,omitempty"`
	// TmuxSession は、接続が tmux で開くときに使う、tmux のセッションの名前である。次のエンジンが同じ tmux の
	// セッションへ戻るために残す。SSH のセッションにはどれも入る。
	TmuxSession string `json:"tmuxSession,omitempty"`
	// ResumeProgram is the OSC 7501 name of a program that ran in it and can be
	// started again in the new shell.
	ResumeProgram string `json:"resumeProgram,omitempty"`
	// ResumeConversation は、ResumeProgram が続けていた会話の番号である。エンジンが、そのプログラムが前面で走って
	// いるのを確かめたときにだけ入る。
	ResumeConversation string `json:"resumeConversation,omitempty"`
	// ResumeFlags は、ResumeProgram を起動し直すときに付け直すフラグを、空白で区切って並べたものである。付け直す
	// フラグとその値は空白を含まない（terminal.ProgramLaunch）。起動に付いていたほかの引数（シークレットを含みうる）
	// は書かない。文字列で持つのは、Session を比べられる値のままにするためである（Save と withoutReopened）。
	ResumeFlags string `json:"resumeFlags,omitempty"`
	// Cols と Rows は、止まる前のターミナルの大きさである。開き直しはエンジンが画面より先に始めるので、シェルを同じ
	// 大きさで始めるために残す。開き直した画面が違う大きさなら、そのあとに画面が送る大きさに変わる。
	Cols uint16 `json:"cols,omitempty"`
	Rows uint16 `json:"rows,omitempty"`
}

// ProgramLaunch は、ResumeProgram を同じ会話で起動し直すのに要るものである。
func (s Session) ProgramLaunch() terminal.ProgramLaunch {
	return terminal.ProgramLaunch{Conversation: s.ResumeConversation, Flags: strings.Fields(s.ResumeFlags)}
}

// withUsableLaunch は、起動し直し方を、このエンジンが組み立てる形のときだけ残す。起動し直し方は開き直すときに
// シェルへ打ち込むので、ほかの形は使わない。付け直すフラグを減らしたバージョンへ更新したときも、セッションは
// 開き直せるよう、記録ごとは断らない。
func (s Session) withUsableLaunch() Session {
	if !terminal.ValidProgramLaunch(s.ResumeProgram, s.ProgramLaunch()) {
		s.ResumeConversation, s.ResumeFlags = "", ""
	}
	return s
}

// ShownDirectory は、開き直しの確認に出す作業フォルダである。セッションの名前と行のカードと同じく、ホームの下を ~ で
// 始める（terminal.HomeRelativeDirectory）。SSH のセッションは記録に残した接続先のホームで、ローカルのシェルは
// このマシンのユーザーのホームで縮める。開き直す場所は WorkingDirectory のままである。
func (s Session) ShownDirectory() string {
	home := s.HomeDirectory
	if s.Kind == terminal.KindShell {
		home = terminal.LocalHomeDirectory()
	}
	return terminal.HomeRelativeDirectory(s.WorkingDirectory, home)
}

// RestartsProgram は、開き直すときにユーザーが選べば、ResumeProgram を同じ会話で起動し直せるかを返す。会話の番号が
// 分かり、走っていたフォルダで始まるものだけである。
func (s Session) RestartsProgram() bool {
	return s.ResumeProgram != "" && s.ResumeConversation != "" && s.WorkingDirectory != ""
}

// FromReopenings chooses the sessions worth opening again. Sessions in the
// agents workspace are left out: programs open them with `sshc terminal
// create` and open them again themselves.
func FromReopenings(reopenings []terminal.Reopening) []Session {
	sessions := make([]Session, 0, len(reopenings))
	for _, reopening := range reopenings {
		if reopening.Workspace == terminalworkspace.AgentsID || len(sessions) == MaxSessions {
			continue
		}
		sessions = append(sessions, Session{
			Kind: reopening.Kind, Alias: reopening.Alias, ShellProfile: reopening.ShellProfile,
			Workspace: reopening.Workspace, PinnedTitle: reopening.PinnedTitle,
			WorkingDirectory: reopening.WorkingDirectory, HomeDirectory: reopening.HomeDirectory,
			TmuxSession: reopening.TmuxSession, ResumeProgram: reopening.ResumeProgram,
			ResumeConversation: reopening.ResumeLaunch.Conversation,
			ResumeFlags:        strings.Join(reopening.ResumeLaunch.Flags, " "),
			Cols:               reopening.Size.Cols, Rows: reopening.Size.Rows,
		})
	}
	return sessions
}

func (s Session) valid() bool {
	for _, text := range []string{s.ShellProfile, s.Workspace, s.PinnedTitle, s.WorkingDirectory, s.HomeDirectory, s.TmuxSession, s.ResumeProgram, s.ResumeConversation, s.ResumeFlags} {
		if len(text) > maxTextBytes {
			return false
		}
	}
	if !terminal.ValidTmuxSessionName(s.TmuxSession) {
		return false
	}
	switch s.Kind {
	case terminal.KindSSH:
		return validate.SessionTarget(s.Alias) == nil
	case terminal.KindShell:
		return s.Alias == ""
	}
	return false
}
