package terminal

import "strings"

// LoginEnvironment は、ログインシェルへ渡してよい環境だけを残す。
//
// ターミナルは、それを起動したものの事情を継がない。開始ディレクトリと同じ話で
// ある。常駐プロセスの環境は、それを起動したものがたまたま持っていたもので
// あり、ユーザーはそのどれも選んでいない。npm run から起動されていれば、npm は
// 自分の設定を環境に詰めて渡してくる。`npm_config_prefix` は npm に渡した
// `--prefix` の写しであり、それを継いだシェルの中で nvm は「知らない prefix
// だ」と警告する。ここで開くのはユーザーのシェルであって、ビルドの子ではない。
//
// npm由来の値は落とすだけでよい。起動するのはログインシェルなので、ユーザー本人が
// 設定した値はそのシェルが読む rc で再設定される。一方 TERM は、engineを
// 起動したターミナルではなく、この関数の先にある埋込みTerminalの能力を表す値へ必ず置き換える。
//
// 落とすのは小文字の `npm_` だけである。npm が輸出するのはそれであり、
// NPM_TOKEN のような大文字はユーザーが自分で置いたものだからだ。
//
// 起動元のターミナルが自分のために置いた変数（TERM_PROGRAM、GHOSTTY_ で始まるもの、
// Windows Terminal の WT_SESSION など）も落とす。sshc のターミナルの中では偽りになり、
// プログラムは起動元のターミナルにしかない機能を使おうとする。代わりに sshc の
// ターミナルを表す値を入れる。version は sshc の版で、TERM_PROGRAM_VERSION になる。identity は、ユーザーが選んだ
// 名前（Identities の ID）で、空なら sshc の名前を伝える。
func LoginEnvironment(environ []string, version, identity string) []string {
	kept := make([]string, 0, len(environ)+4)
	for _, entry := range environ {
		name, _, found := strings.Cut(entry, "=")
		if found && (strings.HasPrefix(name, "npm_") || name == "INIT_CWD" || name == "NODE") {
			continue
		}
		// TERM describes the terminal emulator in front of the shell, not the
		// terminal (or launchd/systemd service) which happened to start sshc.
		// Inheriting an empty, dumb, or unrelated value makes line editors such
		// as zsh ZLE choose the wrong erase and cursor capabilities. SSH sessions
		// already advertise this same type when they request their remote PTY.
		if found && (strings.EqualFold(name, "TERM") || describesLaunchingTerminal(name)) {
			continue
		}
		kept = append(kept, entry)
	}
	kept = append(kept, "TERM="+DefaultTerminalType, "COLORTERM="+ColorTerm)
	return append(kept, identityEnvironment(identity, version)...)
}

// launchingTerminalVariables と launchingTerminalPrefixes は、ターミナルや tmux が中のシェルのために
// 置く変数である。sshcエンジンを起動したターミナルのものが、そのまま継がれてくる。TERMINFO は
// Ghostty や kitty が自分の terminfo の場所に向けるもので、継ぐと xterm-256color を引けなくなる。
var launchingTerminalVariables = []string{
	"COLORTERM", "TERM_PROGRAM", "TERM_PROGRAM_VERSION", "TERM_SESSION_ID", "TERMINAL_EMULATOR", "TERMINFO",
	"LC_TERMINAL", "LC_TERMINAL_VERSION", "COLORFGBG", "VTE_VERSION", "WINDOWID",
	"WT_SESSION", "WT_PROFILE_ID",
	// tmux、screen、Zellij が中のシェルに置く、つないでいるセッションの印である。継ぐと、シェルで実行した tmux は
	// 入れ子だと判断して断り、ペインの操作は外側の画面に届く。TMUX_TMPDIR や ZELLIJ_CONFIG_DIR のような
	// ユーザーの設定は残すので、接頭辞ではなく名前を挙げる。screen の WINDOW は一般的な名前で、
	// ユーザーの変数と見分けられないので残す。
	"TMUX", "TMUX_PANE", "STY", "ZELLIJ", "ZELLIJ_SESSION_NAME", "ZELLIJ_PANE_ID",
	// sshc のターミナルの中で sshcエンジンを起動したときの、そのターミナルのセッションである。
	SessionIDVariable,
}

var launchingTerminalPrefixes = []string{"GHOSTTY_", "KITTY_", "WEZTERM_", "ALACRITTY_", "ITERM_", "KONSOLE_", "VSCODE_"}

// describesLaunchingTerminal は、Windows の環境変数の名前が大文字と小文字を区別しないので、
// 大文字にして比べる。
func describesLaunchingTerminal(name string) bool {
	upper := strings.ToUpper(name)
	for _, variable := range launchingTerminalVariables {
		if upper == variable {
			return true
		}
	}
	for _, prefix := range launchingTerminalPrefixes {
		if strings.HasPrefix(upper, prefix) {
			return true
		}
	}
	return false
}
