package storage

import (
	"errors"
	"syscall"
)

// TargetState は、中断した変更の対象ひとつが、いまどの状態にあるかである。
type TargetState string

const (
	// TargetBefore と TargetAfter は、対象が記録にある変更前・変更後のとおりであること。変更前と変更後が
	// 同じ対象（中身の変わらない書き込みなど）は TargetBefore にする。
	TargetBefore TargetState = "before"
	TargetAfter  TargetState = "after"
	// TargetChanged は、対象が変更前とも変更後とも違うこと。中断のあとに sshc の外で書き換えられている。
	TargetChanged TargetState = "changed"
	// TargetUnreadable は、対象を読めず、どの状態か分からないこと。
	TargetUnreadable TargetState = "unreadable"
)

// PendingTarget は、中断した変更の対象ひとつと、いまの状態である。
type PendingTarget struct {
	Path   string
	Target string
	Action string
	State  TargetState
}

// PendingRecovery は、中断した変更ひとつについて、できる片付け方と、対象のいまの状態である。
type PendingRecovery struct {
	CanComplete bool
	CanRollback bool
	// CanDiscard は、記録を破棄できること（Discard）。
	CanDiscard bool
	Targets    []PendingTarget
}

// PendingRecovery は、中断した変更 identifier のできる片付け方と、対象ごとのいまの状態を読む。
//
// PendingContents と違い、変更前でも変更後でもない対象があっても失敗しない。破棄を確かめる画面が、どの対象の
// せいで片付けられないかを見せるために読む。変更用の錠を持って読む理由は PendingContents と同じである。
func (m *Manager) PendingRecovery(identifier string) (PendingRecovery, error) {
	unlock, err := m.workspace.lockMutation()
	if err != nil {
		return PendingRecovery{}, err
	}
	defer unlock()

	record, _, err := m.readPendingRecord(identifier)
	if err != nil {
		return PendingRecovery{}, err
	}
	item := m.pendingItem(record)
	recovery := PendingRecovery{
		CanComplete: item.CanComplete, CanRollback: item.CanRollback, CanDiscard: record.discardable(),
		Targets: make([]PendingTarget, 0, len(record.Entries)),
	}
	for _, entry := range record.Entries {
		recovery.Targets = append(recovery.Targets, PendingTarget{
			Path: entry.Path, Target: entry.Target, Action: entry.Action, State: m.targetState(entry),
		})
	}
	return recovery, nil
}

// targetState は、エントリひとつの対象が、いまどの状態にあるかを返す。
func (m *Manager) targetState(entry journalEntry) TargetState {
	evidence, err := m.entryEvidence(entry)
	if err != nil {
		return stateOfUnmatchedTarget(err)
	}
	switch evidence {
	case evidenceApplied:
		return TargetAfter
	case evidenceUnapplied:
		return TargetBefore
	}
	return m.stateOfSameTarget(entry)
}

// stateOfSameTarget は、変更前と変更後が同じ姿のエントリ（evidenceNone）の対象を見る。entryEvidence は、証拠に
// ならない対象を読まずに返すので、外から書き換えられたかどうかはここで初めて分かる。
func (m *Manager) stateOfSameTarget(entry journalEntry) TargetState {
	if entry.Action == actionMakeDir {
		present, err := m.directoryPresent(entry.Path)
		if err != nil {
			return stateOfUnmatchedTarget(err)
		}
		if !present {
			return TargetChanged
		}
		return TargetBefore
	}
	digest, exists, err := m.targetDigest(entry.Path)
	if err != nil {
		return stateOfUnmatchedTarget(err)
	}
	if !exists || digest != entry.Digest {
		return TargetChanged
	}
	return TargetBefore
}

// stateOfUnmatchedTarget は、対象を記録と照らせなかった理由 err から、対象が別のものに変わったのか、読めないだけ
// なのかを分ける。シンボリックリンク、フォルダ、上限を超えるファイルは、sshc が書いたファイルではない。ENOTDIR は、
// 途中のフォルダの場所にファイルがあるとき。
func stateOfUnmatchedTarget(err error) TargetState {
	for _, replaced := range []error{ErrRecoveryStateUnknown, ErrSymlinkPath, ErrNotRegularFile, ErrFileTooLarge, syscall.ENOTDIR} {
		if errors.Is(err, replaced) {
			return TargetChanged
		}
	}
	return TargetUnreadable
}
