package application

import (
	"sshc/internal/effective"
	"sshc/internal/secret"
	"sshc/internal/snippets"
	"sshc/internal/storage"
)

// SaveWithSecrets は、設定の保存と、それに伴う Vault と起動スニペットの変更を 1 つのトランザクションにする。
// 改名は割り当てを新しい alias へ移し、Host の宣言を消す保存は、その alias の起動スニペットを消す。同じ alias の接続先が
// ほかのブロックに残る保存では、どちらもしない。
// 行き先が変わる割り当ては、使い続けると確認したものだけを新しい行き先へ結び直す。
//
// Vault がロック中なら、設定と公開の metadata だけを保存する。
func (s *Service) SaveWithSecrets(request EditRequest) (SaveResult, error) {
	vault := s.vault
	if vault == nil || !vault.Unlocked() {
		return s.Save(request)
	}
	transition, confirmed, err := s.reviewedTransition(request)
	if err != nil {
		return SaveResult{}, err
	}
	if transition.isEmpty() {
		return s.Save(request)
	}
	var saved SaveResult
	_, err = s.commitSealed(vault, transition, func(sealed []storage.Change) (storage.Result, error) {
		updated, committed, err := s.commitWithSealedChanges(request, sealed, confirmed)
		saved = updated
		return committed, err
	})
	return saved, err
}

// aliasTransition は、request が名前を変えるブロックと消すブロックの alias の、割り当ての変更を返す。同じ alias を宣言する
// ブロックがほかのファイルに残るかは、ここでは見ない（keepDeclaredAliases）。
func (s *Service) aliasTransition(request EditRequest) (sealedTransition, error) {
	if request.Kind == EditRename {
		if s.startupSnippets == nil {
			return sealedTransition{}, ErrStartupSnippetsMissing
		}
		return sealedTransition{
			secrets: secret.ConnectionSecretsMutation{Rename: &secret.AliasRename{From: request.Alias, To: request.NewAlias}},
			startup: snippets.StartupTransition{Rename: &snippets.StartupRename{From: request.Alias, To: request.NewAlias}},
		}, nil
	}
	if s.startupSnippets == nil {
		return sealedTransition{}, nil
	}
	removed, err := aliasesRemovedBy(request)
	if err == nil && request.Kind == EditFileDelete {
		removed, err = s.notDeclaredOutside(request.Path, removed)
	}
	return sealedTransition{startup: snippets.StartupTransition{Removed: removed}}, err
}

// reviewedTransition は、保存で名前が変わる alias と消える alias の割り当ての変更に、行き先が変わっても使い続けると確認した
// 割り当ての結び直しを足して返す。確認した割り当ても返す。
func (s *Service) reviewedTransition(request EditRequest) (sealedTransition, []AuthenticationRouteChange, error) {
	transition, err := s.aliasTransition(request)
	if err != nil {
		return sealedTransition{}, nil, err
	}
	assignments, err := s.routeAssignments()
	if err != nil {
		return sealedTransition{}, nil, err
	}
	if len(assignments) == 0 && transition.isEmpty() {
		return transition, nil, nil
	}
	s.saveMutex.Lock()
	defer s.saveMutex.Unlock()
	prepared, err := s.plan(request)
	if err != nil {
		return sealedTransition{}, nil, err
	}
	if err := s.keepDeclaredAliases(&transition, prepared); err != nil {
		return sealedTransition{}, nil, err
	}
	review := routeReview{assignments: assignments, renamed: transition.secrets.Rename, answer: request.AuthenticationRoutes}
	confirmed, err := review.confirmed(s, prepared)
	if err != nil {
		return sealedTransition{}, nil, err
	}
	transition.confirmRoutes(confirmed)
	return transition, confirmed, nil
}

// keepDeclaredAliases は、保存のあとも同じ名前の接続先が残る alias の変更を、transition から外す。割り当ては alias で
// 引くので、使われていないブロックの名前を変えても消しても、割り当ては残る接続先のものである。
func (s *Service) keepDeclaredAliases(transition *sealedTransition, prepared planned) error {
	if prepared.renamedConnection == nil {
		transition.secrets.Rename, transition.startup.Rename = nil, nil
	}
	if len(transition.startup.Removed) == 0 {
		return nil
	}
	after, err := s.plannedGraph(prepared)
	if err != nil {
		return err
	}
	var removed []string
	for _, alias := range transition.startup.Removed {
		if effective.FirstDeclaringFile(after, alias) == "" {
			removed = append(removed, alias)
		}
	}
	transition.startup.Removed = removed
	return nil
}

// commitWithSealedChanges は、request を計画し、暗号化済みの Vault と起動スニペットの文書と一緒に、途中で失敗すれば
// 全部が巻き戻る書き方で確定する。
func (s *Service) commitWithSealedChanges(
	request EditRequest, sealed []storage.Change, confirmed []AuthenticationRouteChange,
) (SaveResult, storage.Result, error) {
	s.saveMutex.Lock()
	defer s.saveMutex.Unlock()
	prepared, err := s.plan(request)
	if err != nil {
		return SaveResult{}, storage.Result{}, err
	}
	if err := s.verifyConfirmedRoutes(prepared, confirmed); err != nil {
		return SaveResult{}, storage.Result{}, err
	}
	storageRequest := s.requestFor(prepared)
	storageRequest.Directories = append(storageRequest.Directories, storage.DirectoryCreate{Path: s.workspace.StateDir()})
	storageRequest.Changes = append(storageRequest.Changes, sealed...)
	committed, err := s.commitAtomicPlannedRequest(prepared, storageRequest)
	if err != nil {
		return SaveResult{}, committed, err
	}
	return s.connectionUpdateResult(committed, prepared), committed, nil
}
