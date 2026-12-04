// Package procstat は、Linux の /proc/<pid>/stat の1行を読む。sshc エンジンのマシンの /proc と、SSH の接続先から
// 読んだものの両方に使うので、どの OS でもビルドする。
package procstat

import "strings"

// 欄の番号は proc(5) の番号（1 から数える）である。
const (
	ProcessGroup = 5
	// TerminalForegroundGroup は、プロセスが属する PTY の、前面のプロセスグループ（tpgid）である。
	TerminalForegroundGroup = 8
	// StartTime は、マシンが起動してから、プロセスが始まるまでの長さ（clock tick）である。
	StartTime = 22
)

// firstFieldAfterName は、名前のすぐ後ろの欄（state）の番号である。
const firstFieldAfterName = 3

// Stat は、/proc/<pid>/stat の1行である。
type Stat struct {
	Name   string
	fields []string
}

// Parse は、/proc/<pid>/stat の行を読む。名前そのものが空白や括弧を含むことがあるので、名前は最後の `)` で終わる。
// 開始時刻の欄まで無い行は読まない。
func Parse(line string) (Stat, bool) {
	open, closing := strings.IndexByte(line, '('), strings.LastIndexByte(line, ')')
	if open < 0 || closing < open {
		return Stat{}, false
	}
	fields := strings.Fields(line[closing+1:])
	if len(fields) <= StartTime-firstFieldAfterName {
		return Stat{}, false
	}
	return Stat{Name: line[open+1 : closing], fields: fields}, true
}

// Field は、番号 number の欄を返す。名前より前の欄（pid と名前）は返さない。
func (s Stat) Field(number int) string {
	index := number - firstFieldAfterName
	if index < 0 || index >= len(s.fields) {
		return ""
	}
	return s.fields[index]
}
