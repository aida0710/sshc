package application

import (
	"errors"
	"fmt"
	"path/filepath"
	"time"

	"sshc/internal/storage"
)

var (
	// ErrChangeNotUndoable は、取り消せない変更を表す。削除でない変更、履歴に無い変更、控えが残っていない変更である。
	ErrChangeNotUndoable = errors.New("the change cannot be undone")
	// ErrChangedAfterDeletion は、削除のあとで、その削除が書いた・運んだ・消した場所を別の変更が変えたことを表す。
	ErrChangedAfterDeletion = errors.New("a file the deletion wrote has changed since")
)

// undoOperation は、削除の取り消しの操作名である。
const undoOperation = "config.undo"

// undoableOperations は、取り消しを受け付ける変更の操作名である。消す前とバイト単位で同じに戻ることを
// テストで確かめた削除だけを載せる。
var undoableOperations = map[string]bool{
	"config." + string(EditDeleteHosts): true,
	"config." + string(EditFileDelete):  true,
	groupDeleteOperation:                true,
}

// undoSecondsFor は、operation の変更を取り消せる秒数を返す。取り消せない変更と、取り消せる時間がオフのときは 0。
func (s *Service) undoSecondsFor(operation string) int {
	if !undoableOperations[operation] {
		return 0
	}
	return int(s.UndoTime() / time.Second)
}

// UndoChange は、完了した削除 identifier をまるごと逆にし、消したものを消す前の状態に戻す。
//
// 削除のあとで、その削除が書いた・運んだ・消した場所のどれかを別の変更が変えていれば、ErrChangedAfterDeletion で
// 断り、何も書かない。あとの保存を黙って巻き戻さないためである。そのときは履歴から1つずつ復元できる。
func (s *Service) UndoChange(identifier string) (SaveResult, error) {
	s.saveMutex.Lock()
	defer s.saveMutex.Unlock()

	reversal, err := s.manager.Reversal(identifier)
	if notReversible(err) {
		return SaveResult{}, fmt.Errorf("%w: %w", ErrChangeNotUndoable, err)
	}
	if err != nil {
		return SaveResult{}, err
	}
	if !undoableOperations[reversal.Operation] {
		return SaveResult{}, ErrChangeNotUndoable
	}
	graph, err := s.resolve()
	if err != nil {
		return SaveResult{}, err
	}
	request := reversal.Request
	request.Operation = undoOperation
	request.Validation = configurationEdit{base: restoredContents(request), baseline: diagnosticBaseline(graph)}
	// 途中で失敗したら、その場で全部を巻き戻す。半分だけ戻った状態を、復旧の画面に残さない。
	result, err := s.manager.CommitAtomic(request)
	if changedSince(err) {
		return SaveResult{}, fmt.Errorf("%w: %w", ErrChangedAfterDeletion, err)
	}
	if err != nil {
		return SaveResult{}, err
	}
	s.applyVaultAutoLock()
	s.reloadVaultAfterRestore(result.Written)
	written := make([]string, 0, len(result.Written))
	for _, path := range result.Written {
		written = append(written, s.displayPath(path))
	}
	return SaveResult{TransactionID: result.ID, Written: written}, nil
}

// notReversible は、Reversal が、逆にできる記録が無いと答えたかを返す。
func notReversible(err error) bool {
	var otherVersion *storage.JournalVersionError
	return errors.Is(err, storage.ErrChangeNotReversible) || errors.Is(err, storage.ErrUnknownTransaction) || errors.As(err, &otherVersion)
}

// changedSince は、逆の変更を断った理由が、元の変更のあとの別の変更かを返す。中身が変わったほかに、運んだファイルが
// もう無いとき、戻す場所に別のファイルができたときも当たる。
func changedSince(err error) bool {
	return IsExternalChange(err) || errors.Is(err, storage.ErrMissingSource) || errors.Is(err, storage.ErrMoveTargetExists)
}

// restoredContents は、取り消しで書き戻すファイルの中身を、パスごとに返す。書き戻すのは削除の前にあった
// 中身なので、その中の parse できない行を、取り消しが持ち込んだものとして断らない。
func restoredContents(request storage.Request) map[string][]byte {
	contents := make(map[string][]byte, len(request.Changes))
	for _, change := range request.Changes {
		contents[filepath.Clean(change.Path)] = change.Contents
	}
	return contents
}
