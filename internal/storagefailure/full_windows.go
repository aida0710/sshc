package storagefailure

import (
	"errors"

	"golang.org/x/sys/windows"
)

// IsFull は、空き容量が無いか、ユーザーに割り当てられた容量を使い切ったために書けなかったかを返す。
func IsFull(err error) bool {
	return errors.Is(err, windows.ERROR_DISK_FULL) || errors.Is(err, windows.ERROR_HANDLE_DISK_FULL) ||
		errors.Is(err, windows.ERROR_DISK_QUOTA_EXCEEDED)
}
