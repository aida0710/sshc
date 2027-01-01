package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"

	"sshc/internal/api"
)

// errSyncNotConfigured は、同期先か同期の暗号化キーがまだ設定されていないことを表す。
var errSyncNotConfigured = errors.New("sync is not configured")

// syncBlockedError は、同期がユーザーの判断を待って、何も変更せずに止まったことを表す。
type syncBlockedError struct{ kind syncBlockedKind }

func (blocked syncBlockedError) Error() string {
	return fmt.Sprintf("sync stopped without changing anything (%s)", blocked.kind)
}

// syncBlockedKind は、--json の kind にそのまま使う、止まった理由である。エンジンの
// sync_remote_moved と sync_remote_deleted は、実行し直せば進みうる失敗なので使わない。
// 止まった同期は、ユーザーが判断するまで、実行し直しても同じ所で止まる。
type syncBlockedKind string

const (
	syncBlockedConflicts     syncBlockedKind = "sync_blocked_conflicts"
	syncBlockedRemovals      syncBlockedKind = "sync_blocked_removals"
	syncBlockedRemoteMoved   syncBlockedKind = "sync_blocked_remote_moved"
	syncBlockedRemoteDeleted syncBlockedKind = "sync_blocked_remote_deleted"
	// syncBlockedUnexplained は、このバージョンの CLI が知らない理由である。
	syncBlockedUnexplained syncBlockedKind = "sync_blocked"
)

// runSyncNow は同期を1回実行する。エンジンは、止まったときも未設定のときも、画面が案内を
// 出せるように 200 と状態を返すので、同期できたかはここで状態から決める。
func runSyncNow(ctx context.Context, engine *engineAPI) (api.SyncStatus, error) {
	var status api.SyncStatus
	if err := engine.sendJSON(ctx, http.MethodPost, "/api/v1/sync/now", struct{}{}, &status); err != nil {
		return api.SyncStatus{}, err
	}
	switch {
	case status.Locked:
		return status, errEngineVaultLocked
	// 未設定なら同期は始まらず、phase は前の巡回の値のままなので、phase より先に見る。
	case !status.Configured || !status.KeyConfigured:
		return status, errSyncNotConfigured
	case status.Auto.Phase == api.AutoSyncPhaseBlocked:
		return status, syncBlockedError{kind: syncBlockedKindOf(status.Auto.Detail)}
	}
	return status, nil
}

// syncBlockedKindOf は、エンジンの remotesync が AutoBlocked に添える detail を kind にする。
func syncBlockedKindOf(detail *string) syncBlockedKind {
	if detail == nil {
		return syncBlockedUnexplained
	}
	switch *detail {
	case "conflicts":
		return syncBlockedConflicts
	case "removals":
		return syncBlockedRemovals
	case "remote_moved":
		return syncBlockedRemoteMoved
	case "remote_deleted":
		return syncBlockedRemoteDeleted
	default:
		return syncBlockedUnexplained
	}
}
