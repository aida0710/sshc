package shellhandover

import (
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"
)

const (
	// killOthersLimit は、止めたプロセスが消えるのを待つ上限である。カーネルの中で止まっているプロセスは、SIGKILL でも
	// すぐには消えない。
	killOthersLimit = time.Second
	// killOthersInterval は、消えたかと、止めるあいだに増えていないかを見る間隔である。
	killOthersInterval = 10 * time.Millisecond
)

// ownCgroup は、このプロセスのサービスの cgroup である。
type ownCgroup struct {
	directory string
	// unit は、サービスの unit の名前（sshc.service）である。
	unit string
}

var errNotInService = errors.New("this process is not in the cgroup of a systemd service")

// findOwnCgroup は、自分の cgroup を探す。サービスのものでなければ断る。ログインのセッションの cgroup を取り違えると、
// 残ったプロセスを止めるときに、ユーザーのほかのプログラムを止めてしまう。
func findOwnCgroup() (ownCgroup, error) {
	contents, err := os.ReadFile("/proc/self/cgroup")
	if err != nil {
		return ownCgroup{}, err
	}
	for line := range strings.Lines(string(contents)) {
		directory, ok := cgroupDirectory(strings.TrimSuffix(line, "\n"))
		if !ok || !strings.HasSuffix(directory, ".service") {
			continue
		}
		if _, err := os.Stat(filepath.Join(directory, "cgroup.procs")); err == nil {
			return ownCgroup{directory: directory, unit: path.Base(directory)}, nil
		}
	}
	return ownCgroup{}, errNotInService
}

// cgroupDirectory は、/proc/self/cgroup の1行が指す cgroup のフォルダを返す。cgroup v2（0::）と、systemd が v1 で
// 使う階層（name=systemd）だけを読む。
func cgroupDirectory(line string) (string, bool) {
	if inUnified, ok := strings.CutPrefix(line, "0::"); ok {
		return filepath.Join("/sys/fs/cgroup", inUnified), true
	}
	if _, inSystemd, ok := strings.Cut(line, ":name=systemd:"); ok {
		return filepath.Join("/sys/fs/cgroup/systemd", inSystemd), true
	}
	return "", false
}

// killOthers は、このプロセスのほかのプロセスを SIGKILL し、消えるのを待つ。止めたプロセスの数を返す。
func (c ownCgroup) killOthers() int {
	killed := map[int]bool{}
	for deadline := time.Now().Add(killOthersLimit); ; time.Sleep(killOthersInterval) {
		others := c.others()
		for _, pid := range others {
			if unix.Kill(pid, unix.SIGKILL) == nil {
				killed[pid] = true
			}
		}
		if len(others) == 0 || time.Now().After(deadline) {
			return len(killed)
		}
	}
}

// others は、cgroup と、その下の cgroup にいる、このプロセスのほかのプロセスを返す。
func (c ownCgroup) others() []int {
	var others []int
	_ = filepath.WalkDir(c.directory, func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || entry.Name() != "cgroup.procs" {
			return nil
		}
		contents, _ := os.ReadFile(name)
		for _, field := range strings.Fields(string(contents)) {
			if pid, err := strconv.Atoi(field); err == nil && pid > 0 && pid != os.Getpid() {
				others = append(others, pid)
			}
		}
		return nil
	})
	return others
}
