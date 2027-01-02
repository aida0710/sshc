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
	// TargetReverted は、対象が変更前の中身だが、あとの対象が変更後になっていること。書き込みは記録の順に進むので、
	// まだ書いていないのではなく、中断のあとに sshc の外で戻されている。
	TargetReverted TargetState = "reverted"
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
	// CanDiscard は、記録を破棄できること（Discard）。破棄できない種類の変更では false になる。読めない対象があるあいだも、
	// 権限を戻せば取り消すか完了できることがあるので false にする。途中で止まった破棄は、もうどちらもできないので、読めない
	// 対象があっても続けられる。
	CanDiscard bool
	// DiscardLoses は、破棄すると、変更前の控えを失う対象のパス（Discard が allow に渡すもの）。
	DiscardLoses []string
	Targets      []PendingTarget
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
		CanComplete: item.CanComplete, CanRollback: item.CanRollback, CanDiscard: record.discardable() && m.canReadDiscarded(record),
		DiscardLoses: m.discardLoses(record), Targets: make([]PendingTarget, 0, len(record.Entries)),
	}
	for _, entry := range record.Entries {
		state, _ := m.targetState(entry)
		recovery.Targets = append(recovery.Targets, PendingTarget{
			Path: entry.Path, Target: entry.Target, Action: entry.Action, State: state,
		})
	}
	m.markReverted(record, recovery.Targets)
	return recovery, nil
}

// canReadDiscarded は、破棄が読むもの（始める前は対象のファイル、いつも一時ファイルのあるフォルダ）を読めるかを返す。
func (m *Manager) canReadDiscarded(record journalRecord) bool {
	if record.Status != statusDiscarding && m.checkTargetsReadable(record) != nil {
		return false
	}
	_, err := m.leftoverTemps(m.reachablePart(record))
	return err == nil
}

// markReverted は、変更後になった最後の対象より前にある、変更前の対象を TargetReverted にする。変更前と変更後が同じ
// 対象は、書き終えていても TargetBefore なので、そのままにする。
func (m *Manager) markReverted(record journalRecord, targets []PendingTarget) {
	written := false
	for index := len(targets) - 1; index >= 0; index-- {
		if targets[index].State == TargetAfter {
			written = true
		}
		if !written || targets[index].State != TargetBefore {
			continue
		}
		if evidence, err := m.entryEvidence(record.Entries[index]); err == nil && evidence == evidenceUnapplied {
			targets[index].State = TargetReverted
		}
	}
}

// targetState は、エントリひとつの対象が、いまどの状態にあるかを返す。TargetUnreadable のときだけ、読めなかった理由も返す。
func (m *Manager) targetState(entry journalEntry) (TargetState, error) {
	evidence, err := m.entryEvidence(entry)
	if err != nil {
		return stateOfUnmatchedTarget(err)
	}
	switch evidence {
	case evidenceApplied:
		return TargetAfter, nil
	case evidenceUnapplied:
		return TargetBefore, nil
	}
	return m.stateOfSameTarget(entry)
}

// stateOfSameTarget は、変更前と変更後が同じ姿のエントリ（evidenceNone）の対象を見る。entryEvidence は、証拠に
// ならない対象を読まずに返すので、外から書き換えられたかどうかはここで初めて分かる。
func (m *Manager) stateOfSameTarget(entry journalEntry) (TargetState, error) {
	if entry.Action == actionMakeDir {
		present, err := m.directoryPresent(entry.Path)
		if err != nil {
			return stateOfUnmatchedTarget(err)
		}
		if !present {
			return TargetChanged, nil
		}
		return TargetBefore, nil
	}
	digest, exists, err := m.targetDigest(entry.Path)
	if err != nil {
		return stateOfUnmatchedTarget(err)
	}
	if !exists || digest != entry.Digest {
		return TargetChanged, nil
	}
	return TargetBefore, nil
}

// stateOfUnmatchedTarget は、対象を記録と照らせなかった理由 err から、対象が別のものに変わったのか、読めないだけ
// なのかを分ける。シンボリックリンク、フォルダ、上限を超えるファイルは、sshc が書いたファイルではない。ENOTDIR は、
// 途中のフォルダの場所にファイルがあるとき。
func stateOfUnmatchedTarget(err error) (TargetState, error) {
	for _, replaced := range []error{ErrRecoveryStateUnknown, ErrSymlinkPath, ErrNotRegularFile, ErrFileTooLarge, syscall.ENOTDIR} {
		if errors.Is(err, replaced) {
			return TargetChanged, nil
		}
	}
	return TargetUnreadable, err
}
