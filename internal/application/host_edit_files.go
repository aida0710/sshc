package application

import (
	"bytes"
	"errors"
	"path/filepath"

	"sshc/internal/config"
	"sshc/internal/storage"
)

// MaxHostEdits は、1 トランザクションで扱う接続先数を API 契約に合わせて制限する。
const MaxHostEdits = 256

var ErrInvalidHostSelection = errors.New("hosts must contain 1-256 distinct targets, each with exactly one base for its file")

// hostEditFiles は、同じファイルへの変更を読み込み順に集約する。
type hostEditFiles struct {
	byPath map[string]*hostEditFile
	order  []*hostEditFile
	// plannedDirectories は、この保存が作るフォルダである。その中のファイルも書き込み先にできる。
	plannedDirectories map[string]bool
}

type hostEditFile struct {
	absolute string
	relative string
	base     []byte
	disk     []byte
	exists   bool
	file     *config.File
	touched  bool
}

func (s *Service) loadHostEditFile(files *hostEditFiles, relative string, base *string) (*hostEditFile, error) {
	absolute, err := AbsolutePath(s.workspace.Root(), relative)
	if err != nil {
		return nil, err
	}
	if existing := files.byPath[absolute]; existing != nil {
		if base != nil && string(existing.base) != *base {
			return nil, ErrInvalidHostSelection
		}
		return existing, nil
	}
	if _, err := s.workspace.ResolveForWriteUnder(absolute, files.plannedDirectories); err != nil {
		return nil, err
	}
	disk, exists, err := s.readConfigurationFile(absolute)
	if err != nil {
		return nil, err
	}
	contents := disk
	if base != nil {
		contents = []byte(*base)
	}
	relative, err = RelativePath(s.workspace.Root(), absolute)
	if err != nil {
		return nil, err
	}
	loaded := &hostEditFile{
		absolute: absolute, relative: relative, base: contents, disk: disk,
		exists: exists, file: config.Parse(contents),
	}
	files.byPath[absolute] = loaded
	files.order = append(files.order, loaded)
	return loaded, nil
}

// loadHostEditSources は、hosts がどれかのファイルを指し、どのファイルもどれかの接続先に
// 使われていることを確かめてから、bases のファイルを 1 回ずつ読む。対応はファイルを読む前に
// 確かめるので、選択の誤りは、ファイルが無いことや書けないことより先に報せる。
func (s *Service) loadHostEditSources(hosts []HostIdentity, bases []FileBase) (*hostEditFiles, error) {
	if len(hosts) == 0 || len(hosts) > MaxHostEdits || len(bases) == 0 || len(bases) > MaxHostEdits {
		return nil, ErrInvalidHostSelection
	}
	unused := map[string]bool{}
	for _, base := range bases {
		absolute, err := AbsolutePath(s.workspace.Root(), base.Path)
		if err != nil {
			return nil, err
		}
		if _, declared := unused[absolute]; declared {
			return nil, ErrInvalidHostSelection
		}
		unused[absolute] = true
	}
	seen := map[HostIdentity]bool{}
	for _, host := range hosts {
		absolute, err := AbsolutePath(s.workspace.Root(), host.Path)
		if err != nil {
			return nil, err
		}
		identity := HostIdentity{Path: absolute, Alias: host.Alias}
		if _, declared := unused[absolute]; !declared || host.Alias == "" || seen[identity] {
			return nil, ErrInvalidHostSelection
		}
		seen[identity] = true
		unused[absolute] = false
	}
	for _, left := range unused {
		if left {
			return nil, ErrInvalidHostSelection
		}
	}
	files := &hostEditFiles{byPath: map[string]*hostEditFile{}}
	for _, base := range bases {
		if _, err := s.loadHostEditFile(files, base.Path, &base.Base); err != nil {
			return nil, err
		}
	}
	return files, nil
}

func (files *hostEditFiles) appendChanges(prepared *planned) error {
	for _, file := range files.order {
		updated := file.file.Render()
		// 飛ばす接続先も画面が読んだ状態か確かめ、古い選択を黙って通さない。
		if !bytes.Equal(file.base, file.disk) {
			return &ConflictError{Report: BuildConflictReport(file.relative, file.base, file.disk, updated)}
		}
		if !file.touched {
			continue
		}
		if file.exists && leavesEmptyGroupFile(file.relative, updated) {
			prepared.appendEmptiedFileRemoval(emptiedFile{absolute: file.absolute, relative: file.relative, previous: file.disk})
			continue
		}
		prepared.changes = append(prepared.changes, storage.Change{
			Path: file.absolute, Contents: updated, Precondition: preconditionFor(file.base, file.exists),
		})
		prepared.base[filepath.Clean(file.absolute)] = file.base
		prepared.preview.Diffs = append(prepared.preview.Diffs,
			BuildFileDiff(file.relative, diskOrNil(file.disk, file.exists), updated))
	}
	return nil
}
