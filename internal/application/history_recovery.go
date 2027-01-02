package application

// PendingRecoveryView は、中断した変更ひとつについて、できる片付け方と、ファイルのいまの状態である。HTTP の形は
// httpserver が api.PendingRecovery に移す。
type PendingRecoveryView struct {
	ID          string
	CanComplete bool
	CanRollback bool
	CanDiscard  bool
	Files       []PendingFileState
}

// PendingFileState は、中断した変更のファイルひとつと、いまの状態（storage.TargetState）である。
type PendingFileState struct {
	Path   string
	Target string
	Action string
	State  string
}

// PendingRecovery は、中断した変更 identifier を完了・取り消し・破棄できるかと、ファイルごとのいまの状態を返す。
// ファイルの中身は返さない。
func (s *Service) PendingRecovery(identifier string) (PendingRecoveryView, error) {
	recovery, err := s.manager.PendingRecovery(identifier)
	if err != nil {
		return PendingRecoveryView{}, err
	}
	view := PendingRecoveryView{
		ID: identifier, CanComplete: recovery.CanComplete, CanRollback: recovery.CanRollback, CanDiscard: recovery.CanDiscard,
		Files: make([]PendingFileState, 0, len(recovery.Targets)),
	}
	for _, target := range recovery.Targets {
		file := PendingFileState{Path: s.displayPath(target.Path), Action: target.Action, State: string(target.State)}
		if target.Target != "" {
			file.Target = s.displayPath(target.Target)
		}
		view.Files = append(view.Files, file)
	}
	return view, nil
}

// DiscardPending は、中断した変更 identifier の記録を破棄する。ファイルはいまの中身のまま残るので、外から書き換えた
// 中身に、メモリの Vault と自動ロックの時間を合わせる。
func (s *Service) DiscardPending(identifier string) error {
	s.saveMutex.Lock()
	defer s.saveMutex.Unlock()
	touched, err := s.manager.Discard(identifier)
	if err != nil {
		return err
	}
	s.applyVaultAutoLock()
	s.reloadVaultFromDisk(touched)
	return nil
}
