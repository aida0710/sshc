package terminal

import "golang.org/x/sys/unix"

// ForegroundProcesses は、前面のプロセスグループのプロセスを sysctl（kern.proc.pgrp）で読む。開始の値
// （StartMark）は、Claude Code が記録に書く形が分からないので空のままにする。
func (p *unixProcess) ForegroundProcesses() ([]ForegroundProcess, bool) {
	group, ok := p.foregroundCommandGroup()
	if !ok {
		return nil, false
	}
	infos, err := unix.SysctlKinfoProcSlice("kern.proc.pgrp", group)
	if err != nil || len(infos) == 0 || len(infos) > maximumForegroundProcesses {
		return nil, false
	}
	processes := make([]ForegroundProcess, 0, len(infos))
	for _, info := range infos {
		processes = append(processes, ForegroundProcess{ID: int(info.Proc.P_pid)})
	}
	return processes, true
}
