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

// ForegroundProgram は、シェルが前面で動かしているプログラムを /proc から読む。
// 名前はカーネルが覚えている実行ファイルの名前（comm、15 バイトまで）である。
func (p *unixProcess) ForegroundProgram() (ForegroundProgram, bool) {
	group, ok := p.foregroundCommandGroup()
	if !ok {
		return ForegroundProgram{}, false
	}
	// プロセスグループの番号は、その先頭のプロセスの番号でもある。先頭が先に
	// 終わったグループ（パイプラインの途中など）は読めず、分からないと答える。
	stat, err := os.ReadFile("/proc/" + strconv.Itoa(group) + "/stat")
	if err != nil {
		return ForegroundProgram{}, false
	}
	uptime, err := os.ReadFile("/proc/uptime")
	if err != nil {
		return ForegroundProgram{}, false
	}
	name, started, ok := parseProcessStat(string(stat))
	since, sinceOK := parseUptime(string(uptime))
	if !ok || !sinceOK || name == "" {
		return ForegroundProgram{}, false
	}
	return ForegroundProgram{Group: group, Name: name, Running: max(since-started, 0)}, true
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
