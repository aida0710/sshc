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

// UnincludedFiles は、設定ファイルとして開いて編集できるのに、~/.ssh/config から sshc がたどった Include の連鎖に
// 入っていないファイルの、~/.ssh からの相対パスを並べて返す。Overview の Files は Include をたどったファイルだけなので、
// 画面はこれが無いと、作っただけのファイルや、改名で Include から外れたファイルを開き直せない。
//
// OpenSSH が読まないとは言い切れない。%h のように sshc が展開できない Include は、読むファイルが決まらず、シンボリックリンクの
// 設定ファイルは sshc が中身を読まないので、その中の Include もたどれない。それだけが読むファイルは、ここに入る。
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
	for _, absolute := range s.unincludedConfPaths(s.includedFiles(graph), root, maxUnincludedFileFolderDepth) {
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
//
// シンボリックリンクを通る Include では、リンク先のファイルも入れる。graph にはリンクを通ったパスだけが入るので、
// フォルダを降りて見つけた実体のパスでは引けず、OpenSSH が読むファイルを読まれないものとして扱ってしまう。
func (s *Service) includedFiles(graph *config.Graph) map[string]bool {
	fileSystem := s.workspace.FileSystem()
	root := s.workspace.Root()
	// ~/.ssh までの道にリンクがあると（macOS の /var など）、EvalSymlinks はそこも解いたパスを返す。フォルダを降りて
	// 見つけるパスは解いていない root から始まるので、解いた root からの相対パスを root につなぎ直したものでも引けるようにする。
	resolvedRoot, err := fileSystem.EvalSymlinks(root)
	if err != nil {
		resolvedRoot = root
	}
	included := make(map[string]bool, len(graph.Order))
	for _, path := range graph.Order {
		included[nativepath.Identity(path)] = true
		// まだ無い ~/.ssh/config や、先の無いリンクには、足すファイルが無い。
		target, err := fileSystem.EvalSymlinks(path)
		if err != nil {
			continue
		}
		included[nativepath.Identity(target)] = true
		if relative, err := filepath.Rel(resolvedRoot, target); err == nil && filepath.IsLocal(relative) {
			included[nativepath.Identity(filepath.Join(root, relative))] = true
		}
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
