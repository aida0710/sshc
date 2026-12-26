//go:build linux || darwin

package terminal

import (
	"errors"

	"golang.org/x/sys/unix"
)

var errNoForegroundGroup = errors.New("terminal: the pseudo terminal has no foreground process group")

// foregroundGroup は、PTY の前面のプロセスグループの番号を返す。シェルが
// コマンドを動かしていないあいだは、シェル自身のグループである。
func (p *unixProcess) foregroundGroup() (int, error) {
	group := 0
	if err := p.BorrowTerminal(func(fd uintptr) (err error) {
		group, err = unix.IoctlGetInt(int(fd), unix.TIOCGPGRP)
		return err
	}); err != nil {
		return 0, err
	}
	if group <= 0 {
		return 0, errNoForegroundGroup
	}
	return group, nil
}

// maximumForegroundProcesses は、前面のグループのプロセスとして答える数の上限である。Claude Code と、それが
// 起動したツールや MCP のサーバーを合わせても数十ほどなので、超えるグループは途中まで答えずに、分からないと
// 答える。途中までの答えでは、グループにほかのプログラムが無いことを言えない。
const maximumForegroundProcesses = 256

// foregroundCommandGroup は、シェルが前面で動かしているコマンドのプロセスグループを返す。
// シェルは自分のプロセスグループの先頭である（Setsid）。前面がシェルのグループなら、
// シェルはプロンプトで入力を待っているか、組み込みのコマンドを動かしているので false を返す。
func (p *unixProcess) foregroundCommandGroup() (int, bool) {
	group, err := p.foregroundGroup()
	if err != nil || group == p.shell {
		return 0, false
	}
	return group, true
}
