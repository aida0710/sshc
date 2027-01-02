package application

import (
	"errors"

	"sshc/internal/secret"
	"sshc/internal/storage"
)

// pendingFileUnopenable は、storage.TargetState に加える、Vault のファイルの状態である。ディスクの Vault をいまの鍵で
// 開けず、この変更の控えを失うと、保存したシークレットを失うおそれがある。
const pendingFileUnopenable = "unopenable"

// PendingRecoveryView は、中断した変更ひとつについて、できる片付け方と、ファイルのいまの状態である。HTTP の形は
// httpserver が api.PendingRecovery に移す。
type PendingRecoveryView struct {
	ID          string
	CanComplete bool
	CanRollback bool
	CanDiscard  bool
	Files       []PendingFileState
}

// PendingFileState は、中断した変更のファイルひとつと、いまの状態（storage.TargetState か pendingFileUnopenable）である。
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
	var vaultErr error
	if !recovery.Discarding {
		// 始めた破棄は、Vault を確かめ直さずに続けられる（storage.Manager.Discard）。
		vaultErr = s.checkStoredVault(touchedBy(recovery.Targets))
	}
	if errors.Is(vaultErr, secret.ErrLocked) {
		return PendingRecoveryView{}, vaultErr
	}
	view := PendingRecoveryView{
		ID: identifier, CanComplete: recovery.CanComplete, CanRollback: recovery.CanRollback, CanDiscard: recovery.CanDiscard && vaultErr == nil,
		Files: make([]PendingFileState, 0, len(recovery.Targets)),
	}
	for _, target := range recovery.Targets {
		file := PendingFileState{Path: s.displayPath(target.Path), Action: target.Action, State: string(target.State)}
		if target.Target != "" {
			file.Target = s.displayPath(target.Target)
		}
		// 読めないだけのときは、権限を直せば開けるかもしれないので、読めないことのほうを伝える。
		if vaultErr != nil && file.Path == secret.WorkspacePath && target.State != storage.TargetUnreadable {
			file.State = pendingFileUnopenable
		}
		view.Files = append(view.Files, file)
	}
	return view, nil
}

func touchedBy(targets []storage.PendingTarget) []string {
	paths := make([]string, 0, len(targets))
	for _, target := range targets {
		paths = append(paths, target.Path)
		if target.Target != "" {
			paths = append(paths, target.Target)
		}
	}
	return paths
}

// checkStoredVault は、touched に Vault のファイルがあるとき、変更の控えを失っても Vault の中身を失わないことを確かめる。
// Vault を組み込まないテストでは、確かめるものが無い。
func (s *Service) checkStoredVault(touched []string) error {
	if s.vault == nil {
		return nil
	}
	return s.vault.CheckStoredVault(touched)
}

// DiscardPending は、中断した変更 identifier の記録を破棄する。ファイルはいまの中身のまま残るので、外から書き換えた
// 中身に、メモリの Vault と自動ロックの時間を合わせる。
//
// ディスクの Vault を開けないときは断る。破棄すると、変更の控えを消し、メモリの Vault もディスクに合わせて閉じるので、
// 保存したシークレットがどこにも残らない。
func (s *Service) DiscardPending(identifier string) error {
	s.saveMutex.Lock()
	defer s.saveMutex.Unlock()
	touched, err := s.manager.Discard(identifier, s.checkStoredVault)
	if err != nil {
		return err
	}
	s.applyVaultAutoLock()
	s.reloadVaultFromDisk(touched)
	return nil
}
