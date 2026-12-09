package terminal

import (
	"os"
	"path/filepath"
	"strings"
	"sync"
)

// 画面に出すフォルダは、ホームフォルダの下を ~ で始める（シェルのプロンプトと同じ書き方）。セッションの名前、行の
// カード、開き直しの確認が、同じ縮め方（HomeRelativeDirectory）を使う。

// HomeRelativeDirectory は、フォルダ directory がホームフォルダ home の下なら、~ で始まる形にする。名前の後ろに
// 出すフォルダを短くするためで、シェルのプロンプトと同じ書き方にそろえる。/home/aida2 は /home/aida の下ではない。
// Windows のドライブのパスは、windowsHomeRelativeDirectory が縮める。
func HomeRelativeDirectory(directory, home string) string {
	if home == "" || directory == "" {
		return directory
	}
	if isWindowsDrivePath(windowsPathOf(directory)) && isWindowsDrivePath(home) {
		return windowsHomeRelativeDirectory(directory, home)
	}
	home = strings.TrimRight(home, "/")
	switch {
	case home == "":
		return directory
	case directory == home:
		return "~"
	case strings.HasPrefix(directory, home+"/"):
		return "~" + directory[len(home):]
	}
	return directory
}

// windowsPathOf は、OSC 7 と SFTP が Windows のドライブのパスに付ける先頭の / を外す（/C:/Users → C:/Users）。
// ほかのパスはそのまま返す。
func windowsPathOf(path string) string {
	if len(path) >= 3 && path[0] == '/' && isWindowsDrivePath(path[1:]) {
		return path[1:]
	}
	return path
}

// isWindowsDrivePath は、path が C: のようなドライブで始まる Windows のパスかを返す。
func isWindowsDrivePath(path string) bool {
	if len(path) < 2 || path[1] != ':' || !isASCIILetter(path[0]) {
		return false
	}
	return len(path) == 2 || path[2] == '/' || path[2] == '\\'
}

func isASCIILetter(character byte) bool {
	return character >= 'a' && character <= 'z' || character >= 'A' && character <= 'Z'
}

// windowsHomeRelativeDirectory は、Windows のドライブのパスを HomeRelativeDirectory と同じく縮める。Windows のパスは
// 大文字と小文字を区別せず、区切りは / も \ も使われる（OSC 7 は /、PowerShell の OSC 9;9 と os.UserHomeDir は \）
// ので、そろえてから比べ、縮めたものは / で区切って出す。ホームの下でなければ、directory をそのまま返す。
func windowsHomeRelativeDirectory(directory, home string) string {
	path := strings.ReplaceAll(windowsPathOf(directory), `\`, "/")
	home = strings.TrimRight(strings.ReplaceAll(home, `\`, "/"), "/")
	if len(path) < len(home) || !strings.EqualFold(path[:len(home)], home) {
		return directory
	}
	rest := path[len(home):]
	switch {
	case rest == "":
		return "~"
	case rest[0] == '/':
		return "~" + rest
	}
	return directory
}

// homeDirectory は、セッションのユーザーのホームフォルダである。ローカルのシェルは sshc エンジンを動かすユーザーで
// 動く。SSH は、Process が知っていればその値（HomeDirectoryReporter）で、知ったものを覚えておく。再接続を待つあいだ
// （Process が無い）と、つながり直した Process が接続先の前面をまだ読んでいないあいだは、覚えた値を返す。同じ接続の
// ユーザーのホームなので変わらない。分からなければ ""。
func (s *Session) homeDirectory() string {
	if s.kind == KindShell {
		return localHomeDirectory()
	}
	process, _ := s.connectedProcess()
	reported := ""
	if reporter, ok := process.(HomeDirectoryReporter); ok {
		reported = reporter.HomeDirectory()
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if reported != "" {
		s.remoteHome = reported
	}
	return s.remoteHome
}

// LocalHomeDirectory は、sshc エンジンを動かしているユーザーのホームフォルダである。ローカルシェルはこのユーザーで
// 動く。分からなければ ""。
func LocalHomeDirectory() string { return localHomeDirectory() }

var localHomeDirectory = sync.OnceValue(func() string {
	home, err := os.UserHomeDir()
	if err != nil {
		return ""
	}
	return filepath.ToSlash(home)
})
