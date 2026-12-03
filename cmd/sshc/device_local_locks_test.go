package main

import (
	"path"
	"testing"

	"sshc/internal/remotesync"
	"sshc/internal/storage"
)

// cmd/sshc が状態ディレクトリに置くロックファイルは、このマシンの sshcエンジンだけのもので、
// remotesync からは参照できない。同期の除外の規則（.sshcignore）を変えても運ばれず、受け取っても
// 書かれないことを、持ち主の定数で確かめる。名前を変えたときに除外から外れるのを止めるためにある。
func TestSyncNeverCarriesTheLocksOfThisMachinesEngine(t *testing.T) {
	for _, name := range []string{engineLockName, serviceMutationLockName} {
		relative := path.Join(storage.StateDirectoryName, name)
		if !remotesync.NeverTravels(relative) {
			t.Errorf("%s が同期でほかのマシンへ運ばれる", relative)
		}
	}
}
