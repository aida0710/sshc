package terminal

import (
	"os"
	"strconv"
	"strings"
	"time"

	"sshc/internal/procstat"
)

// userHZ は、/proc の時間の単位である。Linux は USER_HZ の刻みで報告し、Go がビルドできるどのアーキテクチャでも
// 100 である。
const userHZ = 100

// ForegroundProgram は、ターミナルの前面にいるプログラムを /proc から読む。名前はカーネルが覚えている実行ファイルの
// 名前（comm、15 バイトまで）と起動の引数から決める（ProgramName）。
func (p *unixProcess) ForegroundProgram() (ForegroundProgram, bool) {
	group, err := p.foregroundGroup()
	if err != nil || p.child.Process == nil {
		return ForegroundProgram{}, false
	}
	shellID := p.child.Process.Pid
	front := ForegroundProgram{Group: group, AtPrompt: group == shellID, ObservedAt: time.Now()}
	if shell, ok := readLocalProcess(shellID); ok {
		front.Shell = shell.name
	}
	front.Directory = localProcessDirectory(group)
	if front.AtPrompt {
		front.Name = front.Shell
		return front, front.Name != ""
	}
	// プロセスグループの番号は、その先頭のプロセスの番号でもある。先頭が先に終わったグループ（`ls | less` など）は
	// 読めないので、まだ動き始めたばかりのものと同じく、シェルの名前で答える。
	program, ok := readLocalProcess(group)
	if !ok {
		front.Name, front.Directory = front.Shell, localProcessDirectory(shellID)
		return front, front.Name != ""
	}
	uptime, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return ForegroundProgram{}, false
	}
	since, ok := parseUptime(string(uptime))
	if !ok {
		return ForegroundProgram{}, false
	}
	front.Name, front.Running = program.name, max(since-program.started, 0)
	return front, true
}

// localProcess は、/proc から読んだプロセス1つの名前と開始時刻（起動から数えた長さ）である。
type localProcess struct {
	name    string
	started time.Duration
}

// readLocalProcess は、番号 id のプロセスの名前と開始時刻を読む。起動の引数を読めないときは、カーネルが覚えている
// 名前を使う。
func readLocalProcess(id int) (localProcess, bool) {
	directory := "/proc/" + strconv.Itoa(id)
	stat, err := os.ReadFile(directory + "/stat")
	if err != nil {
		return localProcess{}, false
	}
	command, started, ok := parseProcessStat(string(stat))
	if !ok || command == "" {
		return localProcess{}, false
	}
	commandLine, _ := os.ReadFile(directory + "/cmdline")
	name := ProgramName(command, SplitCommandLine(commandLine))
	return localProcess{name: name, started: started}, name != ""
}

// localProcessDirectory は、番号 id のプロセスの作業フォルダを、ホームフォルダの下なら ~ で始めて返す。読めなければ
// ""。
func localProcessDirectory(id int) string {
	directory, err := os.Readlink("/proc/" + strconv.Itoa(id) + "/cwd")
	if err != nil || !isDirectoryText(directory) {
		return ""
	}
	return HomeRelativeDirectory(directory, localHomeDirectory())
}

// parseProcessStat は、/proc/<pid>/stat の行 `pid (name) state ppid ... starttime ...` から、名前と（起動から
// 数えた）開始時刻を読む。
func parseProcessStat(stat string) (string, time.Duration, bool) {
	parsed, ok := procstat.Parse(stat)
	if !ok {
		return "", 0, false
	}
	ticks, err := strconv.ParseUint(parsed.Field(procstat.StartTime), 10, 64)
	if err != nil {
		return "", 0, false
	}
	return cleanDisplayText(parsed.Name, MaxTitle), time.Duration(ticks) * time.Second / userHZ, true
}

// parseUptime は、マシンが起動してからの長さを /proc/uptime から読む。
func parseUptime(uptime string) (time.Duration, bool) {
	fields := strings.Fields(uptime)
	if len(fields) == 0 {
		return 0, false
	}
	seconds, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return 0, false
	}
	return time.Duration(seconds * float64(time.Second)), true
}
