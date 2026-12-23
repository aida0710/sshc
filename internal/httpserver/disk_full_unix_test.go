//go:build !windows

package httpserver

import "syscall"

// errDiskFull は、空き容量が無いときに OS が返すエラーである。
const errDiskFull = syscall.ENOSPC
