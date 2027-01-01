package application

import (
	"bytes"
	"errors"
	"io/fs"
	"path/filepath"
	"strings"

	"sshc/internal/config"
	"sshc/internal/storage"
)

var (
	ErrCannotTouchEntryFile = errors.New("the entry configuration file cannot be renamed or deleted here")
	// ErrDestinationExists は既に存在するファイルへの名前変更を拒否する。
	ErrDestinationExists = errors.New("a file already exists at that path")
	// ErrSamePath は、どこへも行かない名前変更を拒否する。
	ErrSamePath = errors.New("the destination is the file itself")
	// ErrFileNotFound は、指定されたファイルが操作対象として存在しないことを報告する。
	ErrFileNotFound = errors.New("no such file in the workspace")
	// ErrNotADirectory は、ファイルに向けたディレクトリ操作を拒否する。
	ErrNotADirectory = errors.New("that path is not a directory")
)

type GroupDeclaredError struct{ Group string }

func (e *GroupDeclaredError) Error() string { return "that directory is a declared group" }

const (
	NoticeIncludeNoLongerMatches = "include_no_longer_matches"
	NoticeIncludeNotRewritten    = "include_not_rewritten"
	NoticeIncludeNowUnreached    = "include_now_unreached"
	NoticeDirectoryCreated       = "directory_created"
	NoticeDirectoryRemoved       = "directory_removed"
)

func hasGlobMetacharacter(pattern string) bool {
	return strings.ContainsAny(pattern, "*?[")
}

// includeEdges はグラフ中のすべての Include エッジをファイル順で返す。
func includeEdges(graph *config.Graph) []config.Edge {
	var edges []config.Edge
	for _, path := range graph.Order {
		node, ok := graph.Nodes[path]
		if !ok {
			continue
		}
		edges = append(edges, node.Includes...)
	}
	return edges
}

func (s *Service) planFileRename(graph *config.Graph, request EditRequest) (planned, error) {
	source, err := AbsolutePath(s.workspace.Root(), request.Path)
	if err != nil {
		return planned{}, err
	}
	destination, err := AbsolutePath(s.workspace.Root(), request.DestinationPath)
	if err != nil {
		return planned{}, err
	}
	if filepath.Clean(source) == filepath.Clean(destination) {
		return planned{}, ErrSamePath
	}
	if filepath.Clean(source) == filepath.Clean(graph.Root) {
		return planned{}, ErrCannotTouchEntryFile
	}
	if _, err := s.workspace.ResolveForWrite(source); err != nil {
		return planned{}, err
	}
	directories, err := s.vacantConfigurationPath(destination)
	if err != nil {
		return planned{}, err
	}

	current, exists, err := s.readConfigurationFile(source)
	if err != nil {
		return planned{}, err
	}
	if !exists {
		return planned{}, ErrFileNotFound
	}
	if !bytes.Equal(current, []byte(request.Base)) {
		return planned{}, &ConflictError{
			Report: BuildConflictReport(request.Path, []byte(request.Base), current, current),
		}
	}

	prepared := planned{
		operation: "config." + string(EditFileRename),
		moves: []storage.Move{{
			From:         source,
			To:           destination,
			Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(current)},
		}},
		directories: directories,
		base:        map[string][]byte{},
		baseline:    diagnosticBaseline(graph),
		preview: SavePreview{
			Operation: "config." + string(EditFileRename),
			Diffs: []FileDiff{
				BuildFileDiff(request.Path, current, nil),
				BuildFileDiff(request.DestinationPath, nil, current),
			},
		},
	}

	rewritten, notices, err := s.rewriteIncludes(graph, source, request.Path, request.DestinationPath)
	if err != nil {
		return planned{}, err
	}
	prepared.preview.Notices = notices
	if err := s.appendRewrites(&prepared, rewritten); err != nil {
		return planned{}, err
	}
	if len(rewritten) == 0 && !anyPatternStillMatches(graph, s.workspace.Root(), source, request.DestinationPath) {
		prepared.preview.Notices = append(prepared.preview.Notices,
			Notice{Code: NoticeIncludeNowUnreached, Path: request.DestinationPath})
	}
	stored, precondition, err := s.metadata.Load()
	if err != nil {
		return planned{}, err
	}
	if !precondition.Exists {
		return prepared, nil
	}
	arriving := connectionsIn(request.DestinationPath, config.Parse(current))
	relocated := RelocateHostIdentities(WithoutHosts(stored, arriving), request.Path, request.DestinationPath)
	change, err := s.metadata.Change(relocated, precondition)
	if err != nil {
		return planned{}, err
	}
	if err := s.addChange(&prepared, change); err != nil {
		return planned{}, err
	}
	return prepared, nil
}

func (s *Service) planFileDelete(graph *config.Graph, request EditRequest) (planned, error) {
	target, err := AbsolutePath(s.workspace.Root(), request.Path)
	if err != nil {
		return planned{}, err
	}
	if filepath.Clean(target) == filepath.Clean(graph.Root) {
		return planned{}, ErrCannotTouchEntryFile
	}
	if _, err := s.workspace.ResolveForWrite(target); err != nil {
		return planned{}, err
	}
	current, exists, err := s.readConfigurationFile(target)
	if err != nil {
		return planned{}, err
	}
	if !exists {
		return planned{}, ErrFileNotFound
	}
	if !bytes.Equal(current, []byte(request.Base)) {
		return planned{}, &ConflictError{
			Report: BuildConflictReport(request.Path, []byte(request.Base), current, current),
		}
	}

	prepared := planned{
		operation: "config." + string(EditFileDelete),
		removals: []storage.Removal{{
			Path:         target,
			Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(current)},
			Backup:       true,
		}},
		base:     map[string][]byte{},
		baseline: diagnosticBaseline(graph),
		preview: SavePreview{
			Operation: "config." + string(EditFileDelete),
			Diffs:     []FileDiff{BuildFileDiff(request.Path, current, nil)},
		},
	}

	rewritten, notices, err := s.rewriteIncludes(graph, target, request.Path, "")
	if err != nil {
		return planned{}, err
	}
	prepared.preview.Notices = notices
	if err := s.appendRewrites(&prepared, rewritten); err != nil {
		return planned{}, err
	}
	deletedPath := s.displayPath(target)
	inDeletedFile := func(identity HostIdentity) bool { return identity.Path == deletedPath }
	if err := s.discardHostMetadata(&prepared, inDeletedFile); err != nil {
		return planned{}, err
	}
	return prepared, nil
}

// rewrite は Include 行が変わった 1 つのファイルである。
type rewrite struct {
	absolute string
	display  string
	previous []byte
	updated  []byte
	created  bool
}

func (s *Service) rewriteIncludes(
	graph *config.Graph, absolute, from, to string,
) ([]rewrite, []Notice, error) {
	var notices []Notice
	edited := map[string][]int{}
	for _, edge := range includeEdges(graph) {
		if !matchesTarget(edge, absolute) {
			continue
		}
		if hasGlobMetacharacter(edge.Pattern) {
			if to != "" && patternWouldMatch(edge, s.workspace.Root(), to) {
				continue
			}
			if to != "" {
				notices = append(notices, Notice{
					Code: NoticeIncludeNoLongerMatches,
					Path: s.displayPath(edge.FromPath), Line: edge.Line, Detail: edge.Pattern,
				})
			}
			continue
		}
		if filepath.ToSlash(edge.Pattern) != from {
			notices = append(notices, Notice{
				Code: NoticeIncludeNotRewritten,
				Path: s.displayPath(edge.FromPath), Line: edge.Line, Detail: edge.Pattern,
			})
			continue
		}
		edited[edge.FromPath] = append(edited[edge.FromPath], edge.Line)
	}

	var rewrites []rewrite
	for _, path := range graph.Order {
		lines, ok := edited[path]
		if !ok {
			continue
		}
		previous, exists, err := s.readFile(path)
		if err != nil {
			return nil, nil, err
		}
		if !exists {
			continue
		}
		file := config.Parse(previous)
		updated, err := applyIncludeEdits(file, lines, includeArgumentEdit{from: from, to: to})
		if err != nil {
			return nil, nil, err
		}
		rewrites = append(rewrites, rewrite{
			absolute: path, display: s.displayPath(path), previous: previous, updated: updated,
		})
	}
	return rewrites, notices, nil
}

// includeArgumentEdit は、Include の引数のうち from のファイルを指すものを to に変える編集である。to が空なら、
// その引数を取り除く。
type includeArgumentEdit struct {
	from string
	to   string
}

// applyIncludeEdits は、指定された 1 始まりの行の Include に edit を行う。読むファイルが残らない行は消す。
func applyIncludeEdits(file *config.File, lines []int, edit includeArgumentEdit) ([]byte, error) {
	edited := make(map[int]bool, len(lines))
	for _, line := range lines {
		edited[line-1] = true
	}
	kept := make([]config.Line, 0, len(file.Lines))
	for index, line := range file.Lines {
		if !edited[index] {
			kept = append(kept, line)
			continue
		}
		updated, remains, err := edit.applyTo(line)
		if err != nil {
			return nil, err
		}
		if remains {
			kept = append(kept, updated)
		}
	}
	file.Lines = kept
	return file.Render(), nil
}

// applyTo は、行 line の引数に編集を行い、読むファイルが行に残るかを remains で返す。1 つの行は複数のファイルを
// 読めるので、ほかの引数と行末のコメントは書かれたまま残す。
func (edit includeArgumentEdit) applyTo(line config.Line) (updated config.Line, remains bool, err error) {
	files, comment := splitCommentArguments(line.Arguments)
	arguments := make([]config.Argument, 0, len(line.Arguments))
	for _, argument := range files {
		if len(arguments) == 0 {
			// 先頭の引数を取り除いたら、次の引数が先頭の位置に来る。
			argument.Lead = files[0].Lead
		}
		if filepath.ToSlash(argument.Value) != edit.from {
			arguments = append(arguments, argument)
			continue
		}
		if edit.to == "" {
			continue
		}
		renamed, err := renderArgument(argument.Lead, edit.to)
		if err != nil {
			return config.Line{}, false, err
		}
		arguments = append(arguments, renamed)
	}
	if len(files) > 0 && len(arguments) == 0 {
		return config.Line{}, false, nil
	}
	updated = line
	updated.Arguments = append(arguments, comment...)
	return updated, true, nil
}

func (s *Service) appendRewrites(prepared *planned, rewrites []rewrite) error {
	for _, item := range rewrites {
		precondition := preconditionFor(item.previous, !item.created)
		change := storage.Change{
			Path:         item.absolute,
			Contents:     item.updated,
			Precondition: precondition,
		}
		replaced := false
		for index, existing := range prepared.changes {
			if filepath.Clean(existing.Path) == filepath.Clean(item.absolute) {
				prepared.changes[index] = change
				replaced = true
				break
			}
		}
		if !replaced {
			prepared.changes = append(prepared.changes, change)
		}
		prepared.base[filepath.Clean(item.absolute)] = item.previous
		for index, diff := range prepared.preview.Diffs {
			if diff.Path == item.display {
				prepared.preview.Diffs = append(prepared.preview.Diffs[:index], prepared.preview.Diffs[index+1:]...)
				break
			}
		}
		prepared.preview.Diffs = append(prepared.preview.Diffs,
			BuildFileDiff(item.display, item.previous, item.updated))
	}
	return nil
}

func matchesTarget(edge config.Edge, absolute string) bool {
	for _, match := range edge.Matches {
		if filepath.Clean(match) == filepath.Clean(absolute) {
			return true
		}
	}
	return false
}

func patternWouldMatch(edge config.Edge, root, to string) bool {
	expanded := edge.Expanded
	if expanded == "" {
		expanded = edge.Pattern
	}
	candidate := filepath.Join(root, filepath.FromSlash(to))
	return config.IncludeMatches(filepath.Clean(expanded), filepath.Clean(candidate))
}

func anyPatternStillMatches(graph *config.Graph, root, absolute, to string) bool {
	for _, edge := range includeEdges(graph) {
		if !matchesTarget(edge, absolute) {
			continue
		}
		if patternWouldMatch(edge, root, to) {
			return true
		}
	}
	return false
}

// planDirectoryCreate は、他のすべてと同様にジャーナル記録しつつ 1 つのディレクトリを作る。
func (s *Service) planDirectoryCreate(graph *config.Graph, request EditRequest) (planned, error) {
	target, err := AbsolutePath(s.workspace.Root(), request.Path)
	if err != nil {
		return planned{}, err
	}
	parents, err := s.vacantPath(target)
	if err != nil {
		return planned{}, err
	}
	return planned{
		operation:   "config." + string(EditDirectoryCreate),
		directories: append(parents, target),
		base:        map[string][]byte{},
		baseline:    diagnosticBaseline(graph),
		preview: SavePreview{
			Operation: "config." + string(EditDirectoryCreate),
			Diffs:     []FileDiff{},
			Notices:   []Notice{{Code: NoticeDirectoryCreated, Path: request.Path}},
		},
	}, nil
}

// planDirectoryDelete は空のディレクトリを 1 つ削除する。
func (s *Service) planDirectoryDelete(graph *config.Graph, request EditRequest) (planned, error) {
	target, err := AbsolutePath(s.workspace.Root(), request.Path)
	if err != nil {
		return planned{}, err
	}
	info, statErr := s.workspace.FileSystem().Lstat(target)
	if errors.Is(statErr, fs.ErrNotExist) {
		return planned{}, ErrFileNotFound
	}
	if statErr != nil {
		return planned{}, statErr
	}
	if !info.IsDir() {
		return planned{}, ErrNotADirectory
	}
	if name, declared := s.declaredGroupAt(graph, request.Path); declared {
		return planned{}, &GroupDeclaredError{Group: name}
	}
	return planned{
		operation:         "config." + string(EditDirectoryDelete),
		removeDirectories: []string{filepath.ToSlash(request.Path)},
		base:              map[string][]byte{},
		baseline:          diagnosticBaseline(graph),
		preview: SavePreview{
			Operation: "config." + string(EditDirectoryDelete),
			Diffs:     []FileDiff{},
			Notices:   []Notice{{Code: NoticeDirectoryRemoved, Path: request.Path}},
		},
	}, nil
}

// declaredGroupAt は、このパスがエントリファイルの宣言するグループかどうかを報告する。
func (s *Service) declaredGroupAt(graph *config.Graph, relative string) (string, bool) {
	node := graph.Nodes[s.entryPath]
	if node == nil || node.File == nil {
		return "", false
	}
	cleaned := filepath.ToSlash(filepath.Clean(relative))
	for _, name := range DeclaredGroups(node.File) {
		if GroupDirectory(name) == cleaned || GroupKeyDirectory(name) == cleaned {
			return name, true
		}
	}
	return "", false
}
