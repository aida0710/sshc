package sshclient

import "io/fs"

// permissionForOthers は、Windows では常に付いていないと答える。Go の権限のビットは ACL を表さず、chmod で直すことも
// できない。
func permissionForOthers(string) (fs.FileMode, bool) { return 0, false }
