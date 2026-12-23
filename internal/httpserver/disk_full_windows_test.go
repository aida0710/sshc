package httpserver

import "golang.org/x/sys/windows"

// errDiskFull は、空き容量が無いときに OS が返すエラーである。
const errDiskFull = windows.ERROR_DISK_FULL
