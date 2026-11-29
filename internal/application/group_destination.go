package application

import (
	"errors"
	"io/fs"
)

// NoticeGroupDirectoryCreated は、この保存が、移す先のグループのフォルダを作ることを知らせる。
const NoticeGroupDirectoryCreated = "group_directory_created"

// destinationGroupDirectory は、接続先を移す先のグループのフォルダである。グループを宣言すると
// フォルダを作るが、あとで消されていることがあるので、移す保存のたびに作るものとして載せる
// （あれば何もしない）。
type destinationGroupDirectory struct {
	group    string
	absolute string
	missing  bool
}

// destinationGroupDirectory は、group のフォルダが今あるかを調べる。group が空なら、グループへは移さない。
func (s *Service) destinationGroupDirectory(group string) (destinationGroupDirectory, error) {
	if group == "" {
		return destinationGroupDirectory{}, nil
	}
	absolute, err := AbsolutePath(s.workspace.Root(), GroupDirectory(group))
	if err != nil {
		return destinationGroupDirectory{}, err
	}
	_, statErr := s.workspace.FileSystem().Lstat(absolute)
	if statErr != nil && !errors.Is(statErr, fs.ErrNotExist) {
		return destinationGroupDirectory{}, statErr
	}
	return destinationGroupDirectory{group: group, absolute: absolute, missing: statErr != nil}, nil
}

// plannedDirectories は、書き込み先の解決（storage.Workspace.ResolveForWriteUnder）に渡す、この保存が
// 作るフォルダの集合である。渡さないと、無いフォルダの中のファイルは書き込み先として断られる。
func (directory destinationGroupDirectory) plannedDirectories() map[string]bool {
	if !directory.missing {
		return nil
	}
	return map[string]bool{directory.absolute: true}
}

// addTo は、フォルダをこの保存で作るものとして prepared に載せ、無かったときだけ作ることを知らせる。
func (directory destinationGroupDirectory) addTo(prepared *planned) {
	if directory.group == "" {
		return
	}
	prepared.directories = append(prepared.directories, directory.absolute)
	if directory.missing {
		prepared.preview.Notices = appendNotice(prepared.preview.Notices, Notice{
			Code: NoticeGroupDirectoryCreated, Path: GroupDirectory(directory.group), Detail: directory.group,
		})
	}
}
