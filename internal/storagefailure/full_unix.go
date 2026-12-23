//go:build !windows

package storagefailure

import (
	"errors"

	"golang.org/x/sys/unix"
)

// IsFull は、空き容量が無いか、ユーザーに割り当てられた容量を使い切ったために書けなかったかを返す。
func IsFull(err error) bool {
	return errors.Is(err, unix.ENOSPC) || errors.Is(err, unix.EDQUOT)
}
