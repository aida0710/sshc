package terminal

import "strings"

// Identity は、中のプログラムに伝えるターミナルの名前である。
//
// Claude Code や yazi などは、画像や通知の送り方を、ターミナルに問い合わせた機能ではなく名前で決める。知らない名前の
// ターミナルには送らないので、sshc が受け取れる形でも届かない。ユーザーが選んだときだけ、同じ形を使うターミナルの名前を
// 伝える。TERM は変えない。変えると、接続先に terminfo の無い種別になり、vim や less が動かなくなる。
type Identity struct {
	// ID は、設定（プリセットの terminal.terminalIdentity）の値である。
	ID string
	// VersionReply は、名前とバージョンの問い合わせ（XTVERSION、CSI > 0 q）への返事である。SSH の接続先のプログラムにも
	// 届く。画面が答える（web/src/terminal/terminalIdentity.ts）。
	VersionReply string
	// environment は、そのターミナルが中のシェルに置く変数である。ローカルシェルにだけ渡す。
	environment []string
}

// Identities は、選べる名前である。バージョンは、sshc が受け取れる形をそのターミナルが使い始めたあとのものにする。
// 古いバージョンだと、プログラムは対応していないと判断する。画面の側の一覧は rulegen がここから作る。
var Identities = []Identity{
	{ID: "ghostty", VersionReply: "ghostty 1.3.1", environment: []string{"TERM_PROGRAM=ghostty", "TERM_PROGRAM_VERSION=1.3.1"}},
	// kitty は TERM_PROGRAM を置かない。プログラムは KITTY_WINDOW_ID があるかで見分ける。
	{ID: "kitty", VersionReply: "kitty(0.46.2)", environment: []string{"KITTY_WINDOW_ID=1"}},
	{ID: "iterm2", VersionReply: "iTerm2 3.6.6", environment: []string{
		"TERM_PROGRAM=iTerm.app", "TERM_PROGRAM_VERSION=3.6.6", "LC_TERMINAL=iTerm2", "LC_TERMINAL_VERSION=3.6.6",
	}},
}

// identityEnvironment は、選んだ名前をローカルシェルに伝える変数を返す。空か知らない名前なら、sshc の名前と、その
// バージョン（version）を伝える。
func identityEnvironment(id, version string) []string {
	for _, identity := range Identities {
		if identity.ID == id {
			return identity.environment
		}
	}
	return []string{"TERM_PROGRAM=" + TerminalProgram, "TERM_PROGRAM_VERSION=" + strings.TrimPrefix(version, "v")}
}

// KnownIdentity は、設定の値が選べる名前かを返す。空は、sshc の名前のままにすることである。
func KnownIdentity(id string) bool {
	if id == "" {
		return true
	}
	for _, identity := range Identities {
		if identity.ID == id {
			return true
		}
	}
	return false
}
