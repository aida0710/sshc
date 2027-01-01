package application

import (
	"path/filepath"
	"slices"
	"strings"

	"sshc/internal/config"
	"sshc/internal/platform/nativepath"
)

// maxUnincludedFileFolderDepth は、Includeされていない設定ファイルを探して降りるフォルダの段の上限である。鍵の一覧が
// ~/.ssh を読む深さ（keys の maxScanDepth）と同じで、いちばん深いグループのフォルダも入る。
const maxUnincludedFileFolderDepth = 8

// UnincludedFiles は、設定ファイルとして開いて編集できるのに、~/.ssh/config からのどの Include も読まないファイルの、
// ~/.ssh からの相対パスを並べて返す。Overview の Files は Include をたどったファイルだけなので、画面はこれが無いと、
// 作っただけのファイルや、改名で Include から外れたファイルを開き直せない。
//
// 名前が .conf で終わるファイルだけを返す。作成ではほかの名前も使えるが、ほかの名前が設定か鍵かは中身を読まないと
// 分からず、この一覧のために鍵やメモの中身を読むことになる。
func (s *Service) UnincludedFiles() ([]string, error) {
	graph, err := s.resolve()
	if err != nil {
		return nil, err
	}
	root := s.workspace.Root()
	paths := []string{}
	for _, absolute := range s.unincludedConfPaths(includedFiles(graph), root, maxUnincludedFileFolderDepth) {
		// .conf の名前で置いた鍵と、読めないファイルは、選んでも開けない。
		if _, exists, err := s.readConfigurationFile(absolute); err != nil || !exists {
			continue
		}
		relative, err := RelativePath(root, absolute)
		if err != nil {
			return nil, err
		}
		paths = append(paths, relative)
	}
	slices.Sort(paths)
	return paths, nil
}

// includedFiles は、graph の Include の連鎖に入っているファイルの集まりである。Windows では Include に書いた大文字と
// 小文字が実際の名前と違うことがあるので、パスではなく nativepath.Identity で引く。
func includedFiles(graph *config.Graph) map[string]bool {
	included := make(map[string]bool, len(graph.Order))
	for _, path := range graph.Order {
		included[nativepath.Identity(path)] = true
	}
	return included
}

// unincludedConfPaths は、directory の下にある .conf のファイルのうち、included に入っていないものの絶対パスを返す。
// 下のフォルダへは depth 段まで降りる。名前と場所だけで選び、ファイルの中身は読まない。読めないフォルダは、中の
// ファイルも開けないので飛ばす。
func (s *Service) unincludedConfPaths(included map[string]bool, directory string, depth int) []string {
	entries, err := s.workspace.FileSystem().ReadDir(directory)
	if err != nil {
		return nil
	}
	var paths []string
	for _, entry := range entries {
		path := filepath.Join(directory, entry.Name())
		if s.checkConfigurationPath(path) != nil {
			continue
		}
		if entry.IsDir() {
			if depth > 0 {
				paths = append(paths, s.unincludedConfPaths(included, path, depth-1)...)
			}
			continue
		}
		if strings.HasSuffix(entry.Name(), groupFileSuffix) && !included[nativepath.Identity(path)] {
			paths = append(paths, path)
		}
	}
	return paths
}
