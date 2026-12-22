package application

import (
	"slices"

	"sshc/internal/storage"
)

// reviewedCommit は、行き先が変わる割り当てを確かめてから、計画した変更を確定する 1 回の保存である。
type reviewedCommit struct {
	// answer は、行き先が変わる割り当ての一覧への答えである。
	answer *AuthenticationRouteConfirmation
	// plan は、書く変更を組み立てる。saveMutex を取ったまま呼ぶ。Vault を書く保存では、Vault の錠を取ったあとに
	// もう一度呼ぶ。
	plan func() (planned, error)
	// decided は、この保存がほかの指定で決めるので、確認の一覧に入れない割り当てかを返す。nil なら、どれも入れる。
	decided func(assignment routeAssignment) bool
	// sealed は、計画と同じトランザクションで Vault に加える変更を返す。nil なら、確認した割り当ての結び直しだけを書く。
	sealed func(prepared planned) sealedTransition
	// unchanged は、もう一度組み立てた計画が、Vault の変更を決めたときの計画と食い違えば、断る理由を返す。nil なら
	// 比べない。
	unchanged func(first, replanned planned) error
}

func (commit reviewedCommit) openAssignments(assignments []routeAssignment) []routeAssignment {
	if commit.decided == nil {
		return assignments
	}
	return slices.DeleteFunc(slices.Clone(assignments), commit.decided)
}

func (commit reviewedCommit) transition(prepared planned, confirmed []AuthenticationRouteChange) sealedTransition {
	var transition sealedTransition
	if commit.sealed != nil {
		transition = commit.sealed(prepared)
	}
	transition.confirmRoutes(confirmed)
	return transition
}

// commitReviewed は、行き先が変わる割り当てを答えと照らし、使い続けると答えたものの結び直しと Vault の変更を、
// 計画した変更と 1 つの storage トランザクションで確定する。
//
// Vault の書き手の錠は saveMutex より先に取る決まりである（SaveWithSecrets と UpdateConnection も同じ順）。
// そのため、Vault に加える変更を知るために錠の外で一度計画し、錠を取ってから計画し直す。
//
// Vault を書くときは CommitAtomic を使う。途中で失敗したら設定の変更ごと巻き戻し、メモリ上の Vault と
// ディスクを食い違わせない。Vault を書かないとき（Vault がロック中のときも含む）は Commit で確定する。
func (s *Service) commitReviewed(commit reviewedCommit) (planned, storage.Result, error) {
	assignments, err := s.routeAssignments()
	if err != nil {
		return planned{}, storage.Result{}, err
	}
	s.saveMutex.Lock()
	first, err := commit.plan()
	var confirmed []AuthenticationRouteChange
	if err == nil {
		confirmed, err = routeReview{assignments: commit.openAssignments(assignments), answer: commit.answer}.confirmed(s, first)
	}
	if err != nil {
		s.saveMutex.Unlock()
		return planned{}, storage.Result{}, err
	}
	transition := commit.transition(first, confirmed)
	if transition.isEmpty() {
		defer s.saveMutex.Unlock()
		result, err := s.commitPlannedRequest(first, s.requestFor(first))
		return first, result, err
	}
	s.saveMutex.Unlock()
	if s.vault == nil {
		return planned{}, storage.Result{}, ErrKeyPassphraseVaultMissing
	}

	var committed planned
	result, err := s.commitSealed(s.vault, transition, func(sealed []storage.Change) (storage.Result, error) {
		s.saveMutex.Lock()
		defer s.saveMutex.Unlock()
		replanned, err := commit.replan(first)
		if err != nil {
			return storage.Result{}, err
		}
		if err := s.verifyConfirmedRoutes(replanned, confirmed); err != nil {
			return storage.Result{}, err
		}
		committed = replanned
		request := s.requestFor(replanned)
		if len(sealed) == 0 {
			return s.commitPlannedRequest(replanned, request)
		}
		request.Changes = append(request.Changes, sealed...)
		return s.commitAtomicPlannedRequest(replanned, request)
	})
	if err != nil {
		return planned{}, storage.Result{}, err
	}
	return committed, result, nil
}

func (commit reviewedCommit) replan(first planned) (planned, error) {
	replanned, err := commit.plan()
	if err != nil || commit.unchanged == nil {
		return replanned, err
	}
	return replanned, commit.unchanged(first, replanned)
}
