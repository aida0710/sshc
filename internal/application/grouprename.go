package application

import (
	"bytes"
	"errors"
	"io/fs"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"sshc/internal/config"
	"sshc/internal/keys"
	"sshc/internal/storage"
)

var (
	// ErrGroupExists は、既に存在するグループへの名前変更を拒否する。
	ErrGroupExists = errors.New("a group of that name already exists")
	// ErrGroupSelfNesting は、グループを自分自身の中へ移動することを拒否する。
	ErrGroupSelfNesting = errors.New("a group cannot be nested inside itself")
)

// NoticeGroupDirectoryLeftover は、名前変更後に削除できなかったディレクトリを報告する。
const NoticeGroupDirectoryLeftover = "group_directory_leftover"

// groupDeleteOperation は、グループの削除の操作名である。履歴に残り、取り消せる変更かの判断にも使う。
const groupDeleteOperation = "config.group_delete"

// GroupRenameRequest は、グループの名前を From から To へ変える要求である。
type GroupRenameRequest struct {
	From string
	To   string
	// AuthenticationRoutes は、行き先が変わる割り当ての一覧を見せた確認への答えである。
	AuthenticationRoutes *AuthenticationRouteConfirmation
}

// GroupDeleteRequest は、グループ Name を消し、中の接続を Destination へ移す要求である。Destination が空なら
// connections フォルダの直下へ移す。
type GroupDeleteRequest struct {
	Name        string
	Destination string
	// AuthenticationRoutes は、行き先が変わる割り当ての一覧を見せた確認への答えである。
	AuthenticationRoutes *AuthenticationRouteConfirmation
}

// RenameGroup は、グループのディレクトリと、それを指すすべてのものを改名する。
// グループの鍵に割り当てたパスフレーズも、同じトランザクションで新しいパスへ移す。
func (s *Service) RenameGroup(inventory *keys.Inventory, request GroupRenameRequest) (SaveResult, error) {
	return s.commitGroupPlan(request.AuthenticationRoutes, func(graph *config.Graph) (planned, error) {
		return s.planGroupRename(graph, inventory, request.From, request.To)
	})
}

// DeleteGroup は、グループを消し、その接続と鍵を Destination へ移す。Destination が空なら、接続先は
// 「グループなし」（入口のファイル）へ、鍵は keys/ の直下へ移す。
// 鍵に割り当てたパスフレーズも、同じトランザクションで移す。
func (s *Service) DeleteGroup(inventory *keys.Inventory, request GroupDeleteRequest) (SaveResult, error) {
	return s.commitGroupPlan(request.AuthenticationRoutes, func(graph *config.Graph) (planned, error) {
		return s.planGroupDelete(graph, inventory, request.Name, request.Destination)
	})
}

// commitGroupPlan は、1 つのグループプランを保存と同じコミットの処理に通す。
func (s *Service) commitGroupPlan(answer *AuthenticationRouteConfirmation, plan func(*config.Graph) (planned, error)) (SaveResult, error) {
	if err := s.metadata.EnsureDirectory(); err != nil {
		return SaveResult{}, err
	}
	prepared, result, err := s.commitRelocatingKeyPassphrases(answer, func() (planned, error) {
		graph, err := s.resolve()
		if err != nil {
			return planned{}, err
		}
		return plan(graph)
	})
	if err != nil {
		return SaveResult{}, err
	}
	return s.savedResult(result, prepared), nil
}

// groupRelocation は、グループ操作が移動する 1 つのファイルである。
type groupRelocation struct {
	from string
	to   string
}

func (s *Service) planGroupRename(graph *config.Graph, inventory *keys.Inventory, from, to string) (planned, error) {
	if err := ValidateGroupName(from); err != nil {
		return planned{}, err
	}
	if err := ValidateGroupName(to); err != nil {
		return planned{}, err
	}
	if from == to {
		return planned{}, ErrKeyRelocateUnchanged
	}
	if isGroupOrDescendant(to, from) {
		return planned{}, ErrGroupSelfNesting
	}

	declared := s.declaredGroups(graph)
	renamed := make(map[string]string)
	for _, name := range declared {
		if replacement, ok := renamedGroup(name, from, to); ok {
			renamed[name] = replacement
			continue
		}
		if isGroupOrDescendant(name, to) {
			return planned{}, ErrGroupExists
		}
	}
	if len(renamed) == 0 {
		return planned{}, ErrGroupNotDeclared
	}

	next := make([]string, 0, len(declared))
	for _, name := range declared {
		if replacement, ok := renamed[name]; ok {
			next = append(next, replacement)
			continue
		}
		next = append(next, name)
	}
	prepared, err := s.planGroupLayout(graph, inventory, "config.group_rename", renamed, next, false)
	if err != nil {
		return planned{}, err
	}
	directories, err := s.renamedGroupDirectories(renamed)
	if err != nil {
		return planned{}, err
	}
	prepared.directories = append(prepared.directories, directories...)
	return prepared, nil
}

// renamedGroupDirectories は、名前を変えたグループのフォルダの、新しい場所を親から順に返す。
// 移動元のフォルダは空になれば同じトランザクションで消える。接続先のファイルがあるグループは移動が置き場所を
// 作るが、中身の無いグループは作られないので、ここで作らないとグループのフォルダが無い状態
// （NoticeGroupDirectoryMissing）になる。親を先にするのは、巻き戻しが子から順に消せるようにするためである。
func (s *Service) renamedGroupDirectories(renamed map[string]string) ([]string, error) {
	names := make([]string, 0, len(renamed))
	for _, name := range renamed {
		names = append(names, name)
	}
	sort.Strings(names)
	directories := make([]string, 0, len(names))
	for _, name := range names {
		directory, err := AbsolutePath(s.workspace.Root(), GroupDirectory(name))
		if err != nil {
			return nil, err
		}
		directories = append(directories, directory)
	}
	return directories, nil
}

func (s *Service) planGroupDelete(graph *config.Graph, inventory *keys.Inventory, name, destination string) (planned, error) {
	if err := ValidateGroupName(name); err != nil {
		return planned{}, err
	}
	if destination != "" {
		if err := ValidateGroupName(destination); err != nil {
			return planned{}, err
		}
		if isGroupOrDescendant(destination, name) {
			return planned{}, ErrGroupSelfNesting
		}
	}

	declared := s.declaredGroups(graph)
	removed := make(map[string]bool)
	next := make([]string, 0, len(declared))
	for _, candidate := range declared {
		if isGroupOrDescendant(candidate, name) {
			removed[candidate] = true
			continue
		}
		next = append(next, candidate)
	}
	if len(removed) == 0 {
		return planned{}, ErrGroupNotDeclared
	}
	if destination != "" {
		found := false
		for _, candidate := range next {
			if candidate == destination {
				found = true
			}
		}
		if !found {
			return planned{}, ErrGroupNotDeclared
		}
	}

	moved := make(map[string]string, len(removed))
	for candidate := range removed {
		moved[candidate] = destination
	}
	return s.planGroupLayout(graph, inventory, groupDeleteOperation, moved, next, true)
}

// planGroupLayout は、グループの名前変更や削除に必要な 1 つのトランザクションを構築する。
func (s *Service) planGroupLayout(
	graph *config.Graph,
	inventory *keys.Inventory,
	operation string,
	renamed map[string]string,
	next []string,
	discardPresentation bool,
) (planned, error) {
	layout := &groupLayout{
		service: s, graph: graph, inventory: inventory,
		root: s.workspace.Root(), renamed: renamed, next: next,
		discardPresentation: discardPresentation,
		prepared: planned{
			operation: operation,
			base:      map[string][]byte{},
			baseline:  diagnosticBaseline(graph),
			preview:   SavePreview{Operation: operation},
		},
	}
	if err := layout.stage(); err != nil {
		return planned{}, err
	}
	return layout.prepared, nil
}

type groupLayout struct {
	service   *Service
	graph     *config.Graph
	inventory *keys.Inventory
	root      string
	renamed   map[string]string
	// next は、region がその後に宣言すべきグループ集合である。
	next                []string
	discardPresentation bool

	prepared             planned
	updated              Metadata
	metadataPrecondition storage.Precondition
	connectionMoves      []groupRelocation
	keyMoves             []groupRelocation
	// ungrouped は、入口のファイルへ中身を移して消す、接続先のファイルである。
	ungrouped []ungroupedFile
	// droppedFiles は、別の場所へ運ばずにこの操作で消す、接続先のファイルである。何も書かれていないものと、
	// 中身を入口のファイルへ移すもの（ungrouped）が入る。
	droppedFiles []string
	// entryKeyRewrite は、入口のファイルの、移動する鍵を指す行の書き換えである。無ければ nil。トランザクションは
	// 1 つのパスを 1 回しか扱えないので、stageEntryRegion が生成領域の書き直しと 1 つにまとめる。
	entryKeyRewrite *storage.Change
	entryFile       *config.File
	entryUpdated    []byte
}

// stage は、全局面を順に通す。並びに意味がある。
func (g *groupLayout) stage() error {
	for _, phase := range []func() error{
		g.stageMoves, g.rewriteMovedKeyReferences, g.stageEntryRegion,
		g.stageGroupSettings, g.stageMetadata, g.noteLeftovers,
	} {
		if err := phase(); err != nil {
			return err
		}
	}
	return nil
}

// stageMoves は、移動するファイルを決め、metadata の identity と、グループの既定値の鍵のパスを追従させる。
func (g *groupLayout) stageMoves() error {
	connectionMoves, err := g.service.groupFileMoves(g.renamed, ConnectionsDirectory, GroupDirectory)
	if err != nil {
		return err
	}
	g.connectionMoves = connectionMoves
	keyMoves, err := g.service.groupFileMoves(g.renamed, KeysDirectory, GroupKeyDirectory)
	if err != nil {
		return err
	}
	g.keyMoves = keyMoves
	for _, relocation := range g.keyMoves {
		g.prepared.keyRelocations = append(g.prepared.keyRelocations, RelocatedKeyFile{
			From: relocation.from,
			To:   relocation.to,
		})
	}

	stored, metadataPrecondition, err := g.service.metadata.Load()
	if err != nil {
		return err
	}
	g.metadataPrecondition = metadataPrecondition
	g.updated = stored
	carried := make([]groupRelocation, 0, len(g.connectionMoves))
	for _, relocation := range g.connectionMoves {
		dropped, err := g.dropEmptyConnectionFile(relocation)
		if err != nil {
			return err
		}
		if dropped {
			g.droppedFiles = append(g.droppedFiles, relocation.from)
			continue
		}
		if leavesGroupsForEntry(relocation) {
			if err := g.takeIntoEntry(relocation.from); err != nil {
				return err
			}
			continue
		}
		carried = append(carried, relocation)
	}
	g.connectionMoves = carried
	g.sortUngrouped(groupOrder(stored))
	destinations := map[string]bool{}
	for _, relocation := range append(append([]groupRelocation{}, g.connectionMoves...), g.keyMoves...) {
		// 子のグループ 2 つが同じ名前のファイルを持つと、1 回の操作の中で行き先が重なる。
		if destinations[relocation.to] {
			return &GroupFileCollisionError{Path: relocation.to}
		}
		destinations[relocation.to] = true
		if err := g.stageFileMove(relocation); err != nil {
			return err
		}
	}
	for _, relocation := range g.connectionMoves {
		if err := g.relocateHostMetadata(relocation); err != nil {
			return err
		}
	}
	g.updated.Groups = renameGroupMetadata(g.updated.Groups, g.renamed, g.discardPresentation)
	g.updated, _ = g.service.relocateGroupKeyDefaults(g.updated, g.prepared.keyRelocations)
	return nil
}

// relocateHostMetadata は、ファイル relocation.from の接続先の設定を relocation.to へ付け直す。行き先に残っていた
// 設定は、運ぶ接続先のものではないので引き継がせない。
func (g *groupLayout) relocateHostMetadata(relocation groupRelocation) error {
	contents, err := g.service.workspace.FileSystem().ReadFile(filepath.Join(g.root, filepath.FromSlash(relocation.from)))
	if err != nil {
		return err
	}
	arriving := connectionsIn(relocation.to, config.Parse(contents))
	g.updated = RelocateHostIdentities(WithoutHosts(g.updated, arriving), relocation.from, relocation.to)
	return nil
}

// dropEmptyConnectionFile は、何も書かれていない接続先のファイルを、運ばずにこの操作で消す。消したら true を返す。
// 最後の接続先を消した・移したあとの空のファイルは一覧に出ず、運ぶと行き先の同じ名前のファイルと重なって
// 操作が断られる。History から戻せるようにバックアップを取る。
func (g *groupLayout) dropEmptyConnectionFile(relocation groupRelocation) (bool, error) {
	absolute := filepath.Join(g.root, filepath.FromSlash(relocation.from))
	contents, err := g.service.workspace.FileSystem().ReadFile(absolute)
	if err != nil {
		return false, err
	}
	if len(bytes.TrimSpace(contents)) != 0 {
		return false, nil
	}
	g.prepared.appendEmptiedFileRemoval(emptiedFile{absolute: absolute, relative: relocation.from, previous: contents})
	return true, nil
}

// stageFileMove は、ファイル 1 つの移動をトランザクションへ載せる。行き先に同じ名前のファイルがあれば断る。
func (g *groupLayout) stageFileMove(relocation groupRelocation) error {
	absoluteFrom := filepath.Join(g.root, filepath.FromSlash(relocation.from))
	absoluteTo := filepath.Join(g.root, filepath.FromSlash(relocation.to))
	if _, statErr := g.service.workspace.FileSystem().Lstat(absoluteTo); statErr == nil {
		return &GroupFileCollisionError{Path: relocation.to}
	} else if !errors.Is(statErr, fs.ErrNotExist) {
		return statErr
	}
	contents, readErr := g.service.workspace.FileSystem().ReadFile(absoluteFrom)
	if readErr != nil {
		return readErr
	}
	digest := storage.Digest(contents)
	clear(contents)
	g.prepared.moves = append(g.prepared.moves, storage.Move{
		From:         absoluteFrom,
		To:           absoluteTo,
		Precondition: storage.Precondition{Exists: true, Digest: digest},
	})
	directory, dirErr := AbsolutePath(g.root, path.Dir(relocation.to))
	if dirErr != nil {
		return dirErr
	}
	g.prepared.directories = append(g.prepared.directories, directory)
	return nil
}

// rewriteMovedKeyReferences は、移動する鍵を指す IdentityFile 行を書き換える。
func (g *groupLayout) rewriteMovedKeyReferences() error {
	keyRelocations := make([]keyRelocation, 0, len(g.keyMoves))
	members := make([]keys.Item, 0, len(g.keyMoves))
	for _, relocation := range g.keyMoves {
		item, found := g.inventory.Find(keys.ItemID(relocation.from))
		if !found {
			continue
		}
		members = append(members, *item)
		keyRelocations = append(keyRelocations, keyRelocation(relocation))
	}
	if blockers := g.service.keyRelocationBlockers(g.graph, g.inventory, members, keyRelocations, "", false); len(blockers) > 0 {
		return &GroupBlockedError{Blockers: blockers}
	}
	changes, _, err := g.service.rewriteKeyReferences(members, keyRelocations)
	if err != nil {
		return err
	}
	for _, change := range changes {
		if g.rewriteForEntry(change) {
			continue
		}
		moved, err := g.rewriteAtMoveDestination(change)
		if err != nil {
			return err
		}
		if moved {
			continue
		}
		if err := g.service.addChange(&g.prepared, change); err != nil {
			return err
		}
	}
	return nil
}

// rewriteAtMoveDestination は、書き換える設定ファイルがこの操作で移動するファイルなら、
// その Move を「移動先への書き換え後の新規作成」と「移動元の削除」に置き換えて true を返す。
// グループ内の接続がそのグループの鍵を指すと、同じパスに Change と Move が重なる。storage の
// トランザクションは 1 つのパスを 1 回しか扱えないので、移動と書き換えを 1 つにまとめる。
// 移動元の削除は、書き換えの元にした内容に Precondition で結び付け、History から戻せるように
// バックアップを取る（接続の設定ファイルであり鍵素材ではない）。
func (g *groupLayout) rewriteAtMoveDestination(change storage.Change) (bool, error) {
	source := filepath.Clean(change.Path)
	for index, move := range g.prepared.moves {
		if filepath.Clean(move.From) != source {
			continue
		}
		previous, _, err := g.service.readFile(change.Path)
		if err != nil {
			return false, err
		}
		g.prepared.moves = append(g.prepared.moves[:index], g.prepared.moves[index+1:]...)
		g.prepared.changes = append(g.prepared.changes, storage.Change{Path: move.To, Contents: change.Contents})
		g.prepared.removals = append(g.prepared.removals, storage.Removal{
			Path: move.From, Precondition: change.Precondition, Backup: true,
		})
		g.prepared.base[filepath.Clean(move.To)] = previous
		g.prepared.preview.Diffs = append(g.prepared.preview.Diffs,
			BuildFileDiff(g.service.displayPath(move.To), previous, change.Contents))
		return true, nil
	}
	return false, nil
}

// stageEntryRegion は、エントリファイルの生成領域を、これから宣言されるグループで書き直し、「グループなし」へ
// 移す接続先を入れる。
func (g *groupLayout) stageEntryRegion() error {
	entryContents, entryExists, err := g.service.readFile(g.service.entryPath)
	if err != nil {
		return err
	}
	entryPrecondition := preconditionFor(entryContents, entryExists)
	g.entryFile = config.Parse(entryContents)
	if g.entryKeyRewrite != nil {
		entryPrecondition = g.entryKeyRewrite.Precondition
		g.entryFile = config.Parse(g.entryKeyRewrite.Contents)
	}
	regionPlan, err := PlanRegion(g.entryFile, GroupNameOrder(g.next, groupOrder(g.updated)), g.updated.GroupsPath())
	if err != nil {
		return err
	}
	if err := ApplyRegion(g.entryFile, regionPlan); err != nil {
		return err
	}
	if err := g.insertUngrouped(); err != nil {
		return err
	}
	g.entryUpdated = g.entryFile.Render()
	g.prepared.changes = append(g.prepared.changes, storage.Change{
		Path: g.service.entryPath, Contents: g.entryUpdated, Precondition: entryPrecondition,
	})
	g.prepared.base[filepath.Clean(g.service.entryPath)] = entryContents
	g.prepared.preview.Diffs = append(g.prepared.preview.Diffs,
		BuildFileDiff(entryFileName, diskOrNil(entryContents, entryExists), g.entryUpdated))
	return nil
}

// stageGroupSettings は、groups.sshc.conf を、このトランザクションが生む layout から再生成する。
func (g *groupLayout) stageGroupSettings() error {
	_, err := g.service.refreshGroupSettings(&g.prepared, g.updated)
	return err
}

// stageMetadata は、metadata の変更をトランザクションへ載せる。
func (g *groupLayout) stageMetadata() error {
	metadataChange, err := g.service.metadata.Change(g.updated, g.metadataPrecondition)
	if err != nil {
		return err
	}
	previousMetadata, _, err := g.service.readFile(metadataChange.Path)
	if err != nil {
		return err
	}
	g.prepared.changes = append(g.prepared.changes, metadataChange)
	g.prepared.base[filepath.Clean(metadataChange.Path)] = previousMetadata
	g.prepared.preview.Diffs = append(g.prepared.preview.Diffs,
		BuildFileDiff(g.service.displayPath(metadataChange.Path), previousMetadata, metadataChange.Contents))
	return nil
}

// noteLeftovers は、この操作で空になるディレクトリを消し、中身が残るディレクトリを報告する。
func (g *groupLayout) noteLeftovers() error {
	// この操作が空にするディレクトリは、深い方から順に同じトランザクションで一緒に削除される。
	sources := make([]string, 0, len(g.renamed)*2)
	for name := range g.renamed {
		sources = append(sources, GroupDirectory(name), GroupKeyDirectory(name))
	}
	moving := map[string]bool{}
	for _, relocation := range append(append([]groupRelocation{}, g.connectionMoves...), g.keyMoves...) {
		moving[relocation.from] = true
	}
	for _, dropped := range g.droppedFiles {
		moving[dropped] = true
	}
	emptied, left, err := g.service.emptiedDirectories(sources, moving)
	if err != nil {
		return err
	}
	g.prepared.removeDirectories = append(g.prepared.removeDirectories, emptied...)
	for _, directory := range left {
		name := strings.TrimPrefix(strings.TrimPrefix(directory, ConnectionsDirectory+"/"), KeysDirectory+"/")
		g.prepared.preview.Notices = appendNotice(g.prepared.preview.Notices, Notice{
			Code: NoticeGroupDirectoryLeftover, Detail: name, Path: directory,
		})
	}
	return nil
}

// GroupFileCollisionError は、グループの名前変更・削除が運ぶファイルの行き先（Path）に、同じ名前の
// ファイルがすでにあるか、同じ操作のほかのファイルが向かうことを報告する。
type GroupFileCollisionError struct {
	Path string
}

func (e *GroupFileCollisionError) Error() string {
	return "a file of the same name is already at " + e.Path
}

// GroupBlockedError は、グループ操作が拒否した理由を報告する。
type GroupBlockedError struct {
	Blockers []string
}

func (e *GroupBlockedError) Error() string { return "group operation blocked" }

func (s *Service) groupFileMoves(renamed map[string]string, root string, directoryOf func(string) string) ([]groupRelocation, error) {
	names := make([]string, 0, len(renamed))
	for name := range renamed {
		names = append(names, name)
	}
	sort.Strings(names)

	moves := make([]groupRelocation, 0)
	for _, name := range names {
		source := directoryOf(name)
		absolute := filepath.Join(s.workspace.Root(), filepath.FromSlash(source))
		entries, err := s.workspace.FileSystem().ReadDir(absolute)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		destination := renamed[name]
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			target := root + "/" + entry.Name()
			if destination != "" {
				target = directoryOf(destination) + "/" + entry.Name()
			}
			moves = append(moves, groupRelocation{from: source + "/" + entry.Name(), to: target})
		}
	}
	return moves, nil
}

func renameGroupMetadata(groups []GroupMetadata, renamed map[string]string, discard bool) []GroupMetadata {
	updated := make([]GroupMetadata, 0, len(groups))
	for _, group := range groups {
		destination, affected := renamed[group.Name]
		if !affected {
			updated = append(updated, group)
			continue
		}
		if discard || destination == "" {
			continue
		}
		group.Name = destination
		updated = append(updated, group)
	}
	return updated
}

func groupOrder(metadata Metadata) map[string]int {
	order := make(map[string]int, len(metadata.Groups))
	for _, group := range metadata.Groups {
		order[group.Name] = group.Order
	}
	return order
}

func (s *Service) resolveOverlay(pending map[string][]byte, gone map[string]bool) (*config.Graph, error) {
	resolver := s.resolver
	resolver.Loader = overlayLoader{base: s.resolver.Loader, pending: pending, gone: gone}
	return resolver.Resolve(s.entryPath)
}

func (s *Service) emptiedDirectories(sources []string, moving map[string]bool) (removable, left []string, err error) {
	root := s.workspace.Root()
	ours := map[string]bool{}
	for _, source := range sources {
		ours[source] = true
	}
	seen := map[string]bool{}
	var visit func(relative string) (bool, error)
	visit = func(relative string) (bool, error) {
		absolute := filepath.Join(root, filepath.FromSlash(relative))
		entries, readErr := s.workspace.FileSystem().ReadDir(absolute)
		if errors.Is(readErr, fs.ErrNotExist) {
			return false, nil
		}
		if readErr != nil {
			return false, readErr
		}
		empties := true
		for _, entry := range entries {
			child := relative + "/" + entry.Name()
			if !entry.IsDir() {
				// このトランザクションが移動させないファイルは、ディレクトリを存続させる。
				if !moving[child] {
					empties = false
				}
				continue
			}
			if !ours[child] {
				empties = false
				continue
			}
			childEmpties, childErr := visit(child)
			if childErr != nil {
				return false, childErr
			}
			if !childEmpties {
				empties = false
			}
		}
		if !empties {
			return false, nil
		}
		if !seen[relative] {
			seen[relative] = true
			// 深い順から: これは子が追加され終えた後に実行される。
			removable = append(removable, relative)
		}
		return true, nil
	}

	sort.Strings(sources)
	for _, source := range sources {
		empties, visitErr := visit(source)
		if visitErr != nil {
			return nil, nil, visitErr
		}
		if !empties {
			absolute := filepath.Join(root, filepath.FromSlash(source))
			if _, statErr := s.workspace.FileSystem().Lstat(absolute); statErr == nil {
				left = append(left, source)
			}
		}
	}
	sort.Strings(left)
	return removable, left, nil
}
