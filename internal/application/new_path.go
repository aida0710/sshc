package application

import (
	"errors"
	"io/fs"
	"path/filepath"
	"slices"
)

// vacantConfigurationPath は、absolute に設定ファイルを新しく置けるかを確かめ、そのために作るフォルダを返す。
// 設定ファイルを置けない場所なら ErrNotConfigurationFile、もう何かあれば ErrDestinationExists を返す。
func (s *Service) vacantConfigurationPath(absolute string) ([]string, error) {
	if err := s.checkConfigurationPath(absolute); err != nil {
		return nil, err
	}
	return s.vacantPath(absolute)
}

// vacantPath は、absolute にファイルかフォルダを新しく作れるかを確かめ、そのために作るフォルダを返す。
// 何かあれば、それがファイルでもフォルダでもリンクでも ErrDestinationExists を返す。
func (s *Service) vacantPath(absolute string) ([]string, error) {
	directories, err := s.missingDirectoriesOf(absolute)
	if err != nil {
		return nil, err
	}
	_, err = s.workspace.FileSystem().Lstat(absolute)
	if err == nil {
		return nil, ErrDestinationExists
	}
	if !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	return directories, nil
}

// missingDirectoriesOf は、absolute を置くまでの、まだ無いフォルダを上から順に返す。計画の directories に入れて、
// 同じトランザクションで作るためである。途中がファイルなら ErrNotDirectory、リンクなら ErrSymlinkPath を返す。
func (s *Service) missingDirectoriesOf(absolute string) ([]string, error) {
	root := s.workspace.Root()
	parent := filepath.Dir(absolute)
	if parent == root {
		return nil, nil
	}
	if _, err := s.workspace.ResolveDirectory(parent); err != nil {
		return nil, err
	}
	var missing []string
	for directory := parent; directory != root; directory = filepath.Dir(directory) {
		_, err := s.workspace.FileSystem().Lstat(directory)
		if err == nil {
			break
		}
		if !errors.Is(err, fs.ErrNotExist) {
			return nil, err
		}
		missing = append(missing, directory)
	}
	slices.Reverse(missing)
	return missing, nil
}
