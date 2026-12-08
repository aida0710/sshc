package sshclient

import (
	"io"
	"path"
	"strconv"

	"sshc/internal/procstat"
	"sshc/internal/terminal"
)

// remoteProcFiles は、接続先の /proc を読む口である。*sshcSFTP.Client が満たす。
type remoteProcFiles interface {
	Open(path string) (io.ReadCloser, error)
	ReadLink(path string) (string, error)
}

// remoteProcFileLimit は、/proc/<pid>/stat と cmdline として読む大きさの上限である。stat は 300 バイトほどで、
// 引数は名前を決めるのに初めのいくつかがあれば足りる。長い引数の並びを、接続先から毎回読み切らないために置く。
const remoteProcFileLimit = 4 << 10

// readRemoteFront は、対話のシェル shell の PTY の前面にいるプログラムを、接続先の /proc から読む。home は接続先の
// ユーザーのホームフォルダで、作業フォルダを ~ で始めるのに使う。
func readRemoteFront(files remoteProcFiles, shell int, home string) (remoteFrontReading, bool) {
	shellStat, err := readRemoteStat(files, shell)
	if err != nil {
		return remoteFrontReading{}, false
	}
	group, err := strconv.Atoi(shellStat.Field(procstat.TerminalForegroundGroup))
	if err != nil || group <= 0 {
		return remoteFrontReading{}, false
	}
	shellName := terminal.ProgramName(shellStat.Name, nil)
	program := terminal.ForegroundProgram{
		Group: group, Shell: shellName,
		AtPrompt: shellStat.Field(procstat.ProcessGroup) == strconv.Itoa(group),
	}
	if program.AtPrompt {
		program.Name = shellName
		program.Directory = remoteDirectory(files, shell, home)
		return remoteFrontReading{program: program, start: shellStat.Field(procstat.StartTime)}, shellName != ""
	}
	// プロセスグループの番号は、その先頭のプロセスの番号でもある。先頭が先に終わったグループ（`ls | less` など）は
	// 読めないので、まだ動き始めたばかりのものと同じく、シェルの名前で答える。
	leader, err := readRemoteStat(files, group)
	if err != nil {
		program.Name = shellName
		program.Directory = remoteDirectory(files, shell, home)
		return remoteFrontReading{program: program}, shellName != ""
	}
	program.Name = terminal.ProgramName(leader.Name, readRemoteCommandLine(files, group))
	program.Directory = remoteDirectory(files, group, home)
	return remoteFrontReading{program: program, start: leader.Field(procstat.StartTime)}, program.Name != ""
}

// remoteProcPath は、接続先のプロセス id の /proc の中のファイル name のパスである。
func remoteProcPath(id int, name string) string {
	return path.Join("/proc", strconv.Itoa(id), name)
}

// readRemoteFile は、接続先のファイルを remoteProcFileLimit まで読む。/proc のファイルは大きさが 0 と言うので、
// 大きさは見ずに、終わりまで読む。
func readRemoteFile(files remoteProcFiles, name string) ([]byte, error) {
	reader, err := files.Open(name)
	if err != nil {
		return nil, err
	}
	defer reader.Close()
	return io.ReadAll(io.LimitReader(reader, remoteProcFileLimit))
}

func readRemoteStat(files remoteProcFiles, id int) (procstat.Stat, error) {
	contents, err := readRemoteFile(files, remoteProcPath(id, "stat"))
	if err != nil {
		return procstat.Stat{}, err
	}
	stat, ok := procstat.Parse(string(contents))
	if !ok {
		return procstat.Stat{}, errMalformedRemoteStat
	}
	return stat, nil
}

// readRemoteCommandLine は、接続先のプロセス id の起動の引数を読む。読めなければ nil（名前はカーネルの名前になる）。
func readRemoteCommandLine(files remoteProcFiles, id int) []string {
	contents, err := readRemoteFile(files, remoteProcPath(id, "cmdline"))
	if err != nil {
		return nil
	}
	return terminal.SplitCommandLine(contents)
}

// remoteDirectory は、接続先のプロセス id の作業フォルダを、ホームフォルダの下なら ~ で始めて返す。読めなければ ""。
func remoteDirectory(files remoteProcFiles, id int, home string) string {
	directory, err := files.ReadLink(remoteProcPath(id, "cwd"))
	if err != nil || !path.IsAbs(directory) {
		return ""
	}
	return terminal.HomeRelativeDirectory(directory, home)
}
