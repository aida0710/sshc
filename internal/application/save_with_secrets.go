package application

import (
	"sshc/internal/secret"
	"sshc/internal/snippets"
	"sshc/internal/storage"
)

// SaveWithSecrets は、設定の保存と、それに伴う Vault と起動スニペットの変更を 1 つのトランザクションにする。
// 改名は割り当てを新しい alias へ移し、Host の宣言を消す保存は、その alias の起動スニペットを消す。
// 行き先が変わる割り当ては、使い続けると確認したものだけを新しい行き先へ結び直す。
//
// Vault がロック中なら、設定と公開の metadata だけを保存する。
func (s *Service) SaveWithSecrets(request EditRequest) (SaveResult, error) {
	vault := s.vault
	if vault == nil || !vault.Unlocked() {
		return s.Save(request)
	}
	transition, err := s.aliasTransition(request)
	if err != nil {
		return SaveResult{}, err
	}
	confirmed, err := s.confirmedRoutesOf(request, transition.secrets.Rename)
	if err != nil {
		return SaveResult{}, err
	}
	transition.confirmRoutes(confirmed)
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

// aliasTransition は、保存で名前が変わる alias と消える alias の、割り当ての変更を返す。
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

func (s *Service) confirmedRoutesOf(request EditRequest, renamed *secret.AliasRename) ([]AuthenticationRouteChange, error) {
	assignments, err := s.routeAssignments()
	if err != nil || len(assignments) == 0 {
		return nil, err
	}
	s.saveMutex.Lock()
	defer s.saveMutex.Unlock()
	prepared, err := s.plan(request)
	if err != nil {
		return nil, err
	}
	return routeReview{assignments: assignments, renamed: renamed, answer: request.AuthenticationRoutes}.confirmed(s, prepared)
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
