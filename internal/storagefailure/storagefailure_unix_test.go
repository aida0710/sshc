//go:build !windows

package storagefailure_test

import (
	"errors"
	"fmt"
	"os"
	"testing"

	"golang.org/x/sys/unix"

	"sshc/internal/storagefailure"
)

func TestARefusalOfTheOperatingSystemIsToldApartByWhatFixesIt(t *testing.T) {
	refused := func(errno unix.Errno) error {
		return fmt.Errorf("write the document: %w", &os.PathError{Op: "write", Path: "document.json", Err: errno})
	}
	for name, test := range map[string]struct {
		err  error
		want storagefailure.Reason
	}{
		"no error":               {err: nil, want: storagefailure.Unknown},
		"another failure":        {err: errors.New("the document is damaged"), want: storagefailure.Unknown},
		"the folder is not ours": {err: refused(unix.EACCES), want: storagefailure.PermissionDenied},
		"the owner forbids it":   {err: refused(unix.EPERM), want: storagefailure.PermissionDenied},
		"the disk is full":       {err: refused(unix.ENOSPC), want: storagefailure.Full},
		"the quota is used up":   {err: refused(unix.EDQUOT), want: storagefailure.Full},
		"mounted read-only":      {err: refused(unix.EROFS), want: storagefailure.ReadOnly},
		"the disk is failing":    {err: refused(unix.EIO), want: storagefailure.IOFailed},
	} {
		if got := storagefailure.ReasonOf(test.err); got != test.want {
			t.Errorf("%s: reason = %d, want %d", name, got, test.want)
		}
	}
}
