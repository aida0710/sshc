package terminal

import (
	"os"
	"strconv"

	"sshc/internal/procstat"
)

// ForegroundProcesses は、前面のプロセスグループのプロセスを /proc から探す。Linux には、グループの
// プロセスをまとめて答える仕組みが無いので、プロセスをすべて見る。
func (p *unixProcess) ForegroundProcesses() ([]ForegroundProcess, bool) {
	group, ok := p.foregroundCommandGroup()
	if !ok {
		return nil, false
	}
	entries, err := os.ReadDir("/proc")
	if err != nil {
		return nil, false
	}
	processes := []ForegroundProcess(nil)
	for _, entry := range entries {
		process, member := groupMember(entry.Name(), group)
		if !member {
			continue
		}
		if len(processes) == maximumForegroundProcesses {
			return nil, false
		}
		processes = append(processes, process)
	}
	return processes, len(processes) > 0
}

// groupMember は、/proc の項目 name が、番号 group のグループのプロセスなら、それを返す。
func groupMember(name string, group int) (ForegroundProcess, bool) {
	id, err := strconv.Atoi(name)
	if err != nil {
		return ForegroundProcess{}, false
	}
	// 見ているあいだに終わったプロセスは読めない。もうグループにいないので、飛ばしてよい。
	stat, err := os.ReadFile("/proc/" + name + "/stat")
	if err != nil {
		return ForegroundProcess{}, false
	}
	parsed, ok := procstat.Parse(string(stat))
	if !ok || parsed.Field(procstat.ProcessGroup) != strconv.Itoa(group) {
		return ForegroundProcess{}, false
	}
	return ForegroundProcess{ID: id, StartMark: parsed.Field(procstat.StartTime)}, true
}
