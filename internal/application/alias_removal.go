package application

import (
	"slices"

	"sshc/internal/config"
)

// aliasesRemovedBy は、file_raw・block_raw・delete_hosts・file_delete の保存で、編集したファイルから Host の宣言が消える
// 具体的な alias を返す。同じファイルのほかのブロックが宣言している alias は、割り当てを残すので含めない。
func aliasesRemovedBy(request EditRequest) ([]string, error) {
	if request.Kind == EditDeleteHosts {
		return aliasesRemovedByHostDeletes(request)
	}
	before := config.Parse([]byte(request.Base))
	var after *config.File
	switch request.Kind {
	case EditFileRaw:
		after = config.Parse([]byte(request.Raw))
	case EditBlockRaw:
		after = config.Parse([]byte(request.Base))
		block, found := FindHostBlock(after, request.Alias)
		if !found {
			return nil, ErrHostNotFound
		}
		if err := ReplaceBlock(after, block, request.Raw); err != nil {
			return nil, err
		}
	case EditFileDelete:
		after = config.Parse(nil)
	default:
		return nil, nil
	}
	remaining := make(map[string]bool)
	for _, alias := range declaredAliases(after.Lines) {
		remaining[alias] = true
	}
	var removed []string
	for _, alias := range declaredAliases(before.Lines) {
		if !remaining[alias] {
			removed = append(removed, alias)
		}
	}
	return removed, nil
}

// aliasesRemovedByHostDeletes は、delete_hosts がファイルごとに消す alias を返す。
// 消したあとも同じファイルのほかのブロックが宣言している alias は含めない。
func aliasesRemovedByHostDeletes(request EditRequest) ([]string, error) {
	deleted := make(map[string][]string)
	for _, host := range request.Hosts {
		deleted[host.Path] = append(deleted[host.Path], host.Alias)
	}
	var removed []string
	for _, base := range request.Bases {
		after := config.Parse([]byte(base.Base))
		for _, alias := range deleted[base.Path] {
			if _, err := ExtractHostBlock(after, alias); err != nil {
				return nil, err
			}
		}
		remaining := make(map[string]bool)
		for _, alias := range declaredAliases(after.Lines) {
			remaining[alias] = true
		}
		for _, alias := range declaredAliases(config.Parse([]byte(base.Base)).Lines) {
			if !remaining[alias] {
				removed = append(removed, alias)
			}
		}
	}
	return removed, nil
}

// notDeclaredOutside は、aliases のうち、読み込まれる設定ファイルが path のほかでは宣言していないものを返す。Include されて
// いない控えのようなファイルを削除しても、読み込まれるファイルの接続先は残っているので、割り当てを外さない。
func (s *Service) notDeclaredOutside(path string, aliases []string) ([]string, error) {
	if len(aliases) == 0 {
		return nil, nil
	}
	graph, err := s.resolve()
	if err != nil {
		return nil, err
	}
	declared := make(map[string]bool)
	for _, nodePath := range graph.Order {
		node := graph.Nodes[nodePath]
		if node == nil || node.File == nil || s.displayPath(nodePath) == path {
			continue
		}
		for _, alias := range declaredAliases(node.File.Lines) {
			declared[alias] = true
		}
	}
	return slices.DeleteFunc(aliases, func(alias string) bool { return declared[alias] }), nil
}
