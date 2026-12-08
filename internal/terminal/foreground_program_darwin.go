package terminal

import (
	"bytes"
	"encoding/binary"
	"time"

	"golang.org/x/sys/unix"
)

// ForegroundProgram は、ターミナルの前面にいるプログラムを sysctl（kern.proc.pid）で読む。名前はカーネルが覚えている
// 実行ファイルの名前（p_comm、16 バイトまで）と起動の引数（kern.procargs2）から決める（ProgramName）。macOS の
// 作業フォルダは読まない（読むには libproc が要る）ので、Directory は空で、シェルが報告したフォルダを使う。
func (p *unixProcess) ForegroundProgram() (ForegroundProgram, bool) {
	group, err := p.foregroundGroup()
	if err != nil || p.child.Process == nil {
		return ForegroundProgram{}, false
	}
	shellID := p.child.Process.Pid
	front := ForegroundProgram{Group: group, AtPrompt: group == shellID, ObservedAt: time.Now()}
	if shell, _, ok := readDarwinProcess(shellID); ok {
		front.Shell = shell
	}
	if front.AtPrompt {
		front.Name = front.Shell
		return front, front.Name != ""
	}
	// プロセスグループの番号は、その先頭のプロセスの番号でもある。先頭が先に終わったグループ（`ls | less` など）は
	// 読めないので、まだ動き始めたばかりのものと同じく、シェルの名前で答える。
	name, started, ok := readDarwinProcess(group)
	if !ok {
		front.Name = front.Shell
		return front, front.Name != ""
	}
	front.Name, front.Running = name, max(time.Since(started), 0)
	return front, true
}

// readDarwinProcess は、番号 id のプロセスの名前と開始時刻を読む。
func readDarwinProcess(id int) (string, time.Time, bool) {
	info, err := unix.SysctlKinfoProc("kern.proc.pid", id)
	if err != nil || int(info.Proc.P_pid) != id {
		return "", time.Time{}, false
	}
	command := cleanDisplayText(unix.ByteSliceToString(info.Proc.P_comm[:]), MaxTitle)
	if command == "" {
		return "", time.Time{}, false
	}
	// 引数は、ほかのユーザーのプロセスや終わりかけのプロセスでは読めない。そのときはカーネルの名前を使う。
	arguments, _ := unix.SysctlRaw("kern.procargs2", id)
	name := ProgramName(command, parseProcessArguments(arguments))
	return name, time.Unix(info.Proc.P_starttime.Unix()), name != ""
}

// parseProcessArguments は、kern.procargs2 の値（引数の数、実行ファイルのパス、詰め物の NUL、引数）から、引数を
// 取り出す。形が違えば nil。
func parseProcessArguments(raw []byte) []string {
	const countBytes = 4
	if len(raw) < countBytes {
		return nil
	}
	count := int(binary.LittleEndian.Uint32(raw[:countBytes]))
	rest := raw[countBytes:]
	end := bytes.IndexByte(rest, 0)
	if end < 0 {
		return nil
	}
	rest = bytes.TrimLeft(rest[end:], "\x00")
	arguments := make([]string, 0, count)
	for len(arguments) < count && len(rest) > 0 {
		end := bytes.IndexByte(rest, 0)
		if end < 0 {
			return nil
		}
		arguments = append(arguments, string(rest[:end]))
		rest = rest[end+1:]
	}
	return arguments
}
