package httpserver

import (
	"sshc/internal/api"
	"sshc/internal/terminal"
)

// describeHostKeyChange は、変わったホスト鍵の中身を通信形式に変える。ターミナルのセッションと SFTP の
// タブが同じ形で返す。古い鍵の削除は、Known Hosts 画面と同じ POST /api/v1/known-hosts/delete で行う。
func describeHostKeyChange(change terminal.HostKeyChange) *api.HostKeyChange {
	described := &api.HostKeyChange{
		Alias: change.Alias, HostName: change.HostName,
		KeyType: change.Offered.Type, Fingerprint: change.Offered.Fingerprint,
		SavedKeys: make([]api.SavedHostKey, 0, len(change.Saved)),
	}
	for _, saved := range change.Saved {
		described.SavedKeys = append(described.SavedKeys, api.SavedHostKey{
			Path: saved.Path, Line: saved.Line, Digest: saved.Digest,
			Hosts: saved.Hosts, Hashed: saved.Hashed,
			KeyType: saved.Key.Type, Fingerprint: saved.Key.Fingerprint, Deletable: saved.Deletable,
		})
	}
	return described
}
