package application

import (
	"bytes"
	"path/filepath"

	"sshc/internal/config"
	"sshc/internal/effective"
	"sshc/internal/storage"
)

// この一式は、EditRequest ひとつを planned へ落とす。

func (s *Service) planFileEdit(graph *config.Graph, request EditRequest) (planned, error) {
	absolute, err := AbsolutePath(s.workspace.Root(), request.Path)
	if err != nil {
		return planned{}, err
	}
	directories, err := s.resolveEditedFile(absolute, request)
	if err != nil {
		return planned{}, err
	}
	disk, exists, err := s.readConfigurationFile(absolute)
	if err != nil {
		return planned{}, err
	}
	base := []byte(request.Base)
	file := config.Parse(base)

	var renameFrom, renameTo HostIdentity
	// editedAliases は、直すブロックが保存の前と後に宣言する接続名である。1つのブロックの値は、
	// そのブロックのどの接続名にも効く。
	var editedAliases []string
	if request.Kind == EditFileRaw {
		// ファイル全体の置換ではブロックを検索しない。
		file = config.Parse([]byte(request.Raw))
	} else {
		block, ok := FindHostBlock(file, request.Alias)
		if !ok {
			return planned{}, ErrHostNotFound
		}
		editedAliases = concreteAliases(block.Patterns)
		if request.Kind == EditBlockRaw {
			editedAliases = append(editedAliases, declaredAliases(config.Parse([]byte(request.Raw)).Lines)...)
		}
		mutate, known := hostBlockMutations[request.Kind]
		if !known {
			return planned{}, ErrUnknownEditKind
		}
		if err := mutate(graph, file, block, request); err != nil {
			return planned{}, err
		}
		if request.Kind == EditRename {
			renameFrom = HostIdentity{Path: request.Path, Alias: request.Alias}
			renameTo = HostIdentity{Path: request.Path, Alias: request.NewAlias}
		}
	}
	var renamedConnection *connectionRename
	if request.Kind == EditRename && effective.FirstDeclaringFile(graph, request.Alias) == absolute {
		renamedConnection = &connectionRename{from: request.Alias, to: request.NewAlias}
		if _, err := renameJumpHops(file, request.Alias, request.NewAlias); err != nil {
			return planned{}, err
		}
	}
	updated := file.Render()

	if !bytes.Equal(base, disk) {
		return planned{}, &ConflictError{Report: BuildConflictReport(request.Path, base, disk, updated)}
	}

	precondition := storage.Precondition{}
	if exists {
		precondition = storage.Precondition{Exists: true, Digest: storage.Digest(base)}
	}
	prepared := planned{
		operation:   "config." + string(request.Kind),
		changes:     []storage.Change{{Path: absolute, Contents: updated, Precondition: precondition}},
		directories: directories,
		base:        map[string][]byte{filepath.Clean(absolute): base},
		baseline:    diagnosticBaseline(graph),
		preview: SavePreview{
			Operation: "config." + string(request.Kind),
			Diffs:     []FileDiff{BuildFileDiff(request.Path, diskOrNil(disk, exists), updated)},
		},
		renamedConnection: renamedConnection,
	}

	if renamedConnection != nil {
		if err := s.addJumpRenames(graph, &prepared, absolute, request.Alias, request.NewAlias); err != nil {
			return planned{}, err
		}
	}
	if !renameFrom.IsZero() {
		stored, precondition, err := s.metadata.Load()
		if err != nil {
			return planned{}, err
		}
		renamed := RenameHostIdentity(stored, renameFrom, renameTo)
		renamed = renameGroupJumpDefaults(renamed, request.Alias, request.NewAlias)
		change, err := s.metadata.Change(renamed, precondition)
		if err != nil {
			return planned{}, err
		}
		if err := s.addChange(&prepared, change); err != nil {
			return planned{}, err
		}
	}

	if request.Kind == EditDuplicate {
		// 写した接続は設定を持たない。前にその名前だった接続の設定が残っていれば捨てる。
		duplicate := HostIdentity{Path: request.Path, Alias: request.NewAlias}
		if err := s.discardHostMetadata(&prepared, func(identity HostIdentity) bool { return identity == duplicate }); err != nil {
			return planned{}, err
		}
	}

	switch {
	case request.Kind == EditRename && renamedConnection == nil:
		// 使われていなかったブロックは、新しい名前の接続先になる。元の名前の接続先は、ほかのブロックの値で残る。
		prepared.previewAliases = appendUnrenamed(nil, request.Alias, request.NewAlias)
	case request.Kind == EditRename || request.Kind == EditDuplicate:
		// 名前を変える・写すのは request.Alias だけで、ブロックのほかの接続名の値は変わらない。
		prepared.previewAliases = []previewAlias{{before: request.Alias, after: request.NewAlias}}
	case len(editedAliases) > 0:
		prepared.previewAliases = appendUnrenamed(nil, editedAliases...)
	case request.Alias != "":
		prepared.previewAliases = []previewAlias{unrenamed(request.Alias)}
	}
	return prepared, nil
}

// resolveEditedFile は、request が absolute に書けるかを確かめ、そのために作るフォルダを返す。フォルダを作るのは、
// 新しいファイルを作るときだけである。
func (s *Service) resolveEditedFile(absolute string, request EditRequest) ([]string, error) {
	if request.NewFile {
		return s.vacantConfigurationPath(absolute)
	}
	_, err := s.workspace.ResolveForWrite(absolute)
	return nil, err
}

// planMoveHost は、1 個のホストブロックを別のファイルへ移動する。
func (s *Service) planMoveHost(graph *config.Graph, request EditRequest) (planned, error) {
	root := s.workspace.Root()
	request, err := s.resolveDestination(graph, request)
	if err != nil {
		return planned{}, err
	}
	groupDirectory, err := s.destinationGroupDirectory(request.DestinationGroup)
	if err != nil {
		return planned{}, err
	}
	sourceAbsolute, err := AbsolutePath(root, request.Path)
	if err != nil {
		return planned{}, err
	}
	destinationAbsolute, err := AbsolutePath(root, request.DestinationPath)
	if err != nil {
		return planned{}, err
	}
	if sourceAbsolute == destinationAbsolute {
		return planned{}, ErrSameFileMove
	}
	if _, err := s.workspace.ResolveForWrite(sourceAbsolute); err != nil {
		return planned{}, err
	}
	if _, err := s.workspace.ResolveForWriteUnder(destinationAbsolute, groupDirectory.plannedDirectories()); err != nil {
		return planned{}, err
	}

	destinationDisk, destinationExists, err := s.readFile(destinationAbsolute)
	if err != nil {
		return planned{}, err
	}

	sourceBase := []byte(request.Base)
	destinationBase := []byte(request.DestinationBase)
	if request.DestinationGroup != "" && request.DestinationBase == "" {
		destinationBase = destinationDisk
	}

	sourceFile := config.Parse(sourceBase)
	destinationFile := config.Parse(destinationBase)
	moved, err := MoveHostBlock(sourceFile, destinationFile, request.Alias)
	if err != nil {
		return planned{}, err
	}
	sourceUpdated := sourceFile.Render()
	destinationUpdated := destinationFile.Render()

	sourceDisk, sourceExists, err := s.readFile(sourceAbsolute)
	if err != nil {
		return planned{}, err
	}
	if !bytes.Equal(sourceBase, sourceDisk) {
		return planned{}, &ConflictError{Report: BuildConflictReport(request.Path, sourceBase, sourceDisk, sourceUpdated)}
	}
	if !bytes.Equal(destinationBase, destinationDisk) {
		return planned{}, &ConflictError{
			Report: BuildConflictReport(request.DestinationPath, destinationBase, destinationDisk, destinationUpdated),
		}
	}

	sourcePrecondition := storage.Precondition{}
	if sourceExists {
		sourcePrecondition = storage.Precondition{Exists: true, Digest: storage.Digest(sourceBase)}
	}
	destinationPrecondition := storage.Precondition{}
	if destinationExists {
		destinationPrecondition = storage.Precondition{Exists: true, Digest: storage.Digest(destinationBase)}
	}

	stored, metadataPrecondition, err := s.metadata.Load()
	if err != nil {
		return planned{}, err
	}
	relocated := RenameHostIdentity(stored,
		HostIdentity{Path: request.Path, Alias: request.Alias},
		HostIdentity{Path: request.DestinationPath, Alias: request.Alias},
	)
	metadataChange, err := s.metadata.Change(relocated, metadataPrecondition)
	if err != nil {
		return planned{}, err
	}
	previousMetadata, _, err := s.readFile(metadataChange.Path)
	if err != nil {
		return planned{}, err
	}

	prepared := planned{
		operation: "config.move",
		base: map[string][]byte{
			filepath.Clean(destinationAbsolute): destinationBase,
			filepath.Clean(metadataChange.Path): previousMetadata,
		},
		baseline: diagnosticBaseline(graph),
		preview:  SavePreview{Operation: "config.move"},
	}
	if sourceExists && leavesEmptyGroupFile(request.Path, sourceUpdated) {
		prepared.appendEmptiedFileRemoval(emptiedFile{absolute: sourceAbsolute, relative: request.Path, previous: sourceDisk})
	} else {
		prepared.changes = append(prepared.changes,
			storage.Change{Path: sourceAbsolute, Contents: sourceUpdated, Precondition: sourcePrecondition})
		prepared.base[filepath.Clean(sourceAbsolute)] = sourceBase
		prepared.preview.Diffs = append(prepared.preview.Diffs,
			BuildFileDiff(request.Path, diskOrNil(sourceDisk, sourceExists), sourceUpdated))
	}
	prepared.changes = append(prepared.changes,
		storage.Change{Path: destinationAbsolute, Contents: destinationUpdated, Precondition: destinationPrecondition},
		metadataChange,
	)
	prepared.preview.Diffs = append(prepared.preview.Diffs,
		BuildFileDiff(request.DestinationPath, diskOrNil(destinationDisk, destinationExists), destinationUpdated),
		BuildFileDiff(s.displayPath(metadataChange.Path), previousMetadata, metadataChange.Contents),
	)

	if !s.destinationWillBeRead(graph, destinationAbsolute, request.DestinationPath) {
		prepared.preview.Notices = appendNotice(prepared.preview.Notices, Notice{
			Code:   NoticeDestinationNotIncluded,
			Path:   request.DestinationPath,
			Detail: request.Alias,
		})
	}
	// ディレクトリは、Commit が書き込み path を解決する前に作成される。
	groupDirectory.addTo(&prepared)

	// 移したブロックが宣言する接続名は、どれも書かれる場所が変わる。
	prepared.previewAliases = appendUnrenamed(prepared.previewAliases, declaredAliases(moved)...)
	return prepared, nil
}

func (s *Service) planMetadataEdit(graph *config.Graph, request EditRequest) (planned, error) {
	stored, metadataPrecondition, err := s.metadata.Load()
	if err != nil {
		return planned{}, err
	}
	edited, err := applyMetadataEdit(stored, request)
	if err != nil {
		return planned{}, err
	}
	if request.Kind == EditGroups {
		if err := checkGroupSettingsWritable(edited); err != nil {
			return planned{}, err
		}
	}
	root := s.workspace.Root()
	hosts, _ := ProjectHosts(graph, root)
	identities := make([]HostIdentity, 0, len(hosts))
	for _, host := range hosts {
		if !host.Identity.IsZero() {
			identities = append(identities, host.Identity)
		}
	}
	reconciled, notices := ReconcileMetadata(edited, identities)

	metadataChange, err := s.metadata.Change(reconciled, metadataPrecondition)
	if err != nil {
		return planned{}, err
	}
	previousMetadata, _, err := s.readFile(metadataChange.Path)
	if err != nil {
		return planned{}, err
	}

	prepared := planned{
		operation: "config." + string(request.Kind),
		changes:   []storage.Change{metadataChange},
		base:      map[string][]byte{filepath.Clean(metadataChange.Path): previousMetadata},
		baseline:  diagnosticBaseline(graph),
		preview: SavePreview{
			Operation: "config." + string(request.Kind),
			Diffs: []FileDiff{BuildFileDiff(
				s.displayPath(metadataChange.Path), previousMetadata, metadataChange.Contents)},
			Notices: notices,
		},
	}
	if request.Kind == EditMetadata {
		return prepared, nil
	}

	groupsRelative := reconciled.GroupsPath()
	entryContents, entryExists, err := s.readFile(s.entryPath)
	if err != nil {
		return planned{}, err
	}
	entryFile := config.Parse(entryContents)

	// 宣言済み集合は、生成領域が既に指定しているものすべてに、metadata
	declared := declaredGroupSet(entryFile, reconciled)
	regionPlan, err := PlanRegion(entryFile, declared, groupsRelative)
	if err != nil {
		return planned{}, err
	}
	if err := ApplyRegion(entryFile, regionPlan); err != nil {
		return planned{}, err
	}
	entryUpdated := entryFile.Render()

	if !bytes.Equal(entryUpdated, entryContents) {
		entryPrecondition := storage.Precondition{}
		if entryExists {
			entryPrecondition = storage.Precondition{Exists: true, Digest: storage.Digest(entryContents)}
		}
		prepared.changes = append(prepared.changes, storage.Change{
			Path: s.entryPath, Contents: entryUpdated, Precondition: entryPrecondition,
		})
		prepared.base[filepath.Clean(s.entryPath)] = entryContents
		prepared.preview.Diffs = append(prepared.preview.Diffs,
			BuildFileDiff(entryFileName, diskOrNil(entryContents, entryExists), entryUpdated))
	}

	after, err := s.refreshGroupSettings(&prepared, reconciled)
	if err != nil {
		return planned{}, err
	}
	for _, name := range declared {
		absolute, dirErr := AbsolutePath(root, GroupDirectory(name))
		if dirErr != nil {
			return planned{}, dirErr
		}
		prepared.directories = append(prepared.directories, absolute)
	}

	afterHosts, _ := ProjectHosts(after, root)
	var members []previewAlias
	for _, host := range afterHosts {
		if host.Group != "" && !host.Identity.IsZero() {
			members = appendUnrenamed(members, host.Aliases()...)
		}
	}
	for _, alias := range members {
		if len(prepared.preview.Effective) >= maxEffectivePreviews {
			break
		}
		diff := s.effectiveDiff(graph, after, alias)
		if len(diff.Changes) == 0 {
			continue
		}
		prepared.preview.Effective = append(prepared.preview.Effective, diff)
	}
	return prepared, nil
}
