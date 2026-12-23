package sftp_test

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/sftp"
)

func TestAllowedTransferActionsAreDerivedFromEngineState(t *testing.T) {
	tests := []struct {
		status sftp.TransferJobStatus
		want   []sftp.TransferControlAction
	}{
		{sftp.TransferQueued, []sftp.TransferControlAction{sftp.TransferPauseControl, sftp.TransferCancelControl}},
		{sftp.TransferRunning, []sftp.TransferControlAction{sftp.TransferPauseControl, sftp.TransferCancelControl}},
		{sftp.TransferPaused, []sftp.TransferControlAction{sftp.TransferResumeControl, sftp.TransferCancelControl}},
		{sftp.TransferReattach, []sftp.TransferControlAction{sftp.TransferResumeControl, sftp.TransferCancelControl}},
		{sftp.TransferNeedsOverwrite, []sftp.TransferControlAction{sftp.TransferResumeControl, sftp.TransferCancelControl}},
		{sftp.TransferFailed, []sftp.TransferControlAction{sftp.TransferRetryControl, sftp.TransferCancelControl, sftp.TransferRemoveControl}},
		{sftp.TransferCompleted, []sftp.TransferControlAction{sftp.TransferRemoveControl}},
		{sftp.TransferCancelled, []sftp.TransferControlAction{sftp.TransferRemoveControl}},
	}
	for _, test := range tests {
		t.Run(string(test.status), func(t *testing.T) {
			got := sftp.AllowedTransferActions(sftp.TransferJob{Status: test.status})
			if !slices.Equal(got, test.want) {
				t.Fatalf("actions = %v, want %v", got, test.want)
			}
		})
	}
}

func TestRemoveJobOnlyDismissesRetainedWork(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_remove1", BatchID: "batch_remove01", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 4,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if err := manager.RemoveJob(input.ID); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("remove queued = %v", err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	completed := int64(4)
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction, TransferredBytes: &completed}); err != nil {
		t.Fatal(err)
	}
	if err := manager.RemoveJob(input.ID); err != nil {
		t.Fatal(err)
	}
	if jobs := listJobs(t, manager); len(jobs) != 0 {
		t.Fatalf("jobs after remove = %+v", jobs)
	}
	if err := manager.RemoveJob(input.ID); err != nil {
		t.Fatalf("repeated remove = %v", err)
	}
}

func TestRemoveFailedUploadCleansItsUnpublishedPart(t *testing.T) {
	remote := remoteWith(map[string]node{"/remote": directory("remote")})
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	input := sftp.CreateTransferJob{
		ID: "transfer_remove2", BatchID: "batch_remove02", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/remote/file", TotalBytes: 4,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.StartOwned(t.Context(), input.Alias, input.ID, input.RemotePath, sftp.StartUploadOptions{Size: 4}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AppendOwned(t.Context(), sftp.UploadAppend{Target: sftp.UploadTarget{Alias: input.Alias, ID: input.ID, RemotePath: input.RemotePath}, Offset: 0, Total: 4, Contents: []byte("part")}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "network"}); err != nil {
		t.Fatal(err)
	}
	if err := manager.RemoveJob(input.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := remote.Lstat("/remote/.file.sshc-upload-transfer_remove2.part"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("unpublished part remains: %v", err)
	}
}

func TestRemoveUploadWhoseFirstConnectionFailedDoesNotReconnect(t *testing.T) {
	opens := 0
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
		opens++
		return nil, errors.New("host unavailable")
	}})
	input := sftp.CreateTransferJob{
		ID: "transfer_remove3", BatchID: "batch_remove03", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/remote/file", TotalBytes: 4,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.StartOwned(t.Context(), input.Alias, input.ID, input.RemotePath, sftp.StartUploadOptions{
		Size: 4, SourceFingerprint: "tree-sha256:" + strings.Repeat("a", 64),
	}); err == nil {
		t.Fatal("first connection unexpectedly succeeded")
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "network"}); err != nil {
		t.Fatal(err)
	}
	if err := manager.RemoveJob(input.ID); err != nil {
		t.Fatal(err)
	}
	if opens != 1 {
		t.Fatalf("remove retried unavailable host: opens = %d", opens)
	}
}

func TestCancelAfterCompletionIsIdempotent(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_cancel1", BatchID: "batch_cancel01", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 4,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	completed := int64(4)
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction, TransferredBytes: &completed}); err != nil {
		t.Fatal(err)
	}
	job, err := manager.UpdateJobFromClient(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferCancelAction})
	if err != nil || job.Status != sftp.TransferCompleted {
		t.Fatalf("cancel completed = %+v, %v", job, err)
	}
}

func TestTransferJobsShareConcurrencyAndTrackRate(t *testing.T) {
	now := time.Date(2026, 8, 25, 0, 0, 0, 0, time.UTC)
	manager := newTestTransferManager(t, nil)
	manager.ConfigureJobs(2, func() time.Time { return now })
	for _, input := range []sftp.CreateTransferJob{
		{ID: "transfer_upload1", BatchID: "batch_upload01", Alias: "edge", Direction: sftp.TransferUpload, Kind: sftp.TransferFile, Name: "a.bin", RemotePath: "/a.bin", TotalBytes: 1_000},
		{ID: "transfer_download", BatchID: "batch_download", Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: "b.bin", RemotePath: "/b.bin", TotalBytes: 2_000},
		{ID: "transfer_folder1", BatchID: "batch_folder01", Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFolder, Name: "folder", RemotePath: "/folder", TotalBytes: -1},
	} {
		if _, err := manager.CreateJob(input); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := manager.UpdateJob("transfer_upload1", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob("transfer_download", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob("transfer_folder1", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); !errors.Is(err, sftp.ErrTransferLimit) {
		t.Fatalf("third start = %v, want limit", err)
	}
	now = now.Add(time.Second)
	progress := int64(400)
	job, err := manager.UpdateJob("transfer_upload1", sftp.UpdateTransferJob{Action: sftp.TransferProgressAction, TransferredBytes: &progress})
	if err != nil {
		t.Fatal(err)
	}
	if job.BytesPerSecond != 400 || job.RemainingSeconds != 2 {
		t.Fatalf("rate = %f, eta = %d", job.BytesPerSecond, job.RemainingSeconds)
	}
	if _, err := manager.UpdateJob("transfer_upload1", sftp.UpdateTransferJob{Action: sftp.TransferPauseAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob("transfer_folder1", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatalf("released slot was not reusable: %v", err)
	}
}

func TestTransferJobStateMachineRejectsRollbackAndRetriesOnlyFailedJob(t *testing.T) {
	now := time.Date(2026, 8, 25, 0, 0, 0, 0, time.UTC)
	manager := newTestTransferManager(t, nil)
	manager.ConfigureJobs(1, func() time.Time { return now })
	created, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_retry1", BatchID: "batch_retry001", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "failed.bin", RemotePath: "/failed.bin", TotalBytes: 10,
	})
	if err != nil || created.Status != sftp.TransferQueued || created.Attempt != 1 {
		t.Fatalf("created = %+v, %v", created, err)
	}
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	progress := int64(6)
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferProgressAction, TransferredBytes: &progress}); err != nil {
		t.Fatal(err)
	}
	rollback := int64(5)
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferProgressAction, TransferredBytes: &rollback}); !errors.Is(err, sftp.ErrOffsetMismatch) {
		t.Fatalf("rollback = %v", err)
	}
	failed, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "connection_lost"})
	if err != nil || failed.Status != sftp.TransferFailed || failed.TransferredBytes != 6 {
		t.Fatalf("failed = %+v, %v", failed, err)
	}
	retried, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferRetryAction})
	if err != nil || retried.Status != sftp.TransferQueued || retried.Attempt != 2 || retried.TransferredBytes != 6 {
		t.Fatalf("retried = %+v, %v", retried, err)
	}
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction}); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("complete before running = %v", err)
	}
}

func TestTransferJobCreateIsIdempotentAndRejectsChangedIdentity(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_same01", BatchID: "batch_same0001", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "same", RemotePath: "/same", TotalBytes: 3,
	}
	first, err := manager.CreateJob(input)
	if err != nil {
		t.Fatal(err)
	}
	second, err := manager.CreateJob(input)
	if err != nil || second.CreatedAt != first.CreatedAt {
		t.Fatalf("idempotent create = %+v, %v", second, err)
	}
	input.RemotePath = "/other"
	if _, err := manager.CreateJob(input); !errors.Is(err, sftp.ErrConflict) {
		t.Fatalf("changed identity = %v", err)
	}
}

func TestTransferJobValidatesFileSplitOverrides(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	base := sftp.CreateTransferJob{
		ID: "transfer_split01", BatchID: "batch_split001", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "large.bin", RemotePath: "/large.bin", TotalBytes: 1 << 20,
		LargeFileThresholdBytes: 50 << 20, LargeFileParallelism: sftp.MaxLargeFileParallelism, LargeFileChunkBytes: 512 << 20,
	}
	created, err := manager.CreateJob(base)
	if err != nil || created.LargeFileThresholdBytes != 50<<20 || created.LargeFileParallelism != sftp.MaxLargeFileParallelism || created.LargeFileChunkBytes != 512<<20 {
		t.Fatalf("created split override = %+v, %v", created, err)
	}
	for index, mutate := range []func(*sftp.CreateTransferJob){
		func(input *sftp.CreateTransferJob) { input.LargeFileThresholdBytes = sftp.MinLargeFileThreshold - 1 },
		func(input *sftp.CreateTransferJob) { input.LargeFileParallelism = sftp.MaxLargeFileParallelism + 1 },
		func(input *sftp.CreateTransferJob) { input.LargeFileChunkBytes = sftp.MinLargeFileChunkBytes - 1 },
		func(input *sftp.CreateTransferJob) { input.Kind = sftp.TransferFolder },
	} {
		invalid := base
		invalid.ID = fmt.Sprintf("transfer_bad_%02d", index)
		mutate(&invalid)
		if _, err := manager.CreateJob(invalid); !errors.Is(err, sftp.ErrInvalidTransfer) {
			t.Errorf("invalid split override %d = %v", index, err)
		}
	}
	upload := base
	upload.ID = "transfer_upload1"
	upload.Direction = sftp.TransferUpload
	if _, err := manager.CreateJob(upload); err != nil {
		t.Fatalf("upload split override: %v", err)
	}
}

func TestTransferLedgerOwnsBatchMetadataAndClearsOnlyFinishedJobs(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	completed, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_metadata", BatchID: "batch_metadata1", BatchName: "project", BatchKind: sftp.TransferFolder,
		Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: "file.bin",
		RemotePath: "/project/file.bin", TotalBytes: 4, LastModified: 123,
	})
	if err != nil || completed.BatchName != "project" || completed.BatchKind != sftp.TransferFolder || completed.LastModified != 123 {
		t.Fatalf("created metadata = %+v, %v", completed, err)
	}
	if _, err := manager.UpdateJob(completed.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	progress := int64(4)
	if _, err := manager.UpdateJob(completed.ID, sftp.UpdateTransferJob{Action: sftp.TransferProgressAction, TransferredBytes: &progress}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(completed.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction}); err != nil {
		t.Fatal(err)
	}
	active, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_active1", BatchID: "batch_metadata1", BatchName: "project", BatchKind: sftp.TransferFolder,
		Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: "active.bin",
		RemotePath: "/project/active.bin", TotalBytes: 8,
	})
	if err != nil {
		t.Fatal(err)
	}
	if removed, err := manager.ClearFinished(); err != nil || removed != 1 {
		t.Fatalf("removed = %d, err = %v; want 1", removed, err)
	}
	jobs := listJobs(t, manager)
	if len(jobs) != 1 || jobs[0].ID != active.ID {
		t.Fatalf("remaining jobs = %+v", jobs)
	}
}

func TestQueueReorderMovesOnlyWaitingJobs(t *testing.T) {
	now := time.Date(2026, 8, 25, 0, 0, 0, 0, time.UTC)
	manager := newTestTransferManager(t, nil)
	manager.ConfigureJobs(1, func() time.Time { return now })
	for _, id := range []string{"transfer_first01", "transfer_second1", "transfer_third01"} {
		if _, err := manager.CreateJob(sftp.CreateTransferJob{
			ID: id, BatchID: "batch_reorder1", Alias: "edge", Direction: sftp.TransferDownload,
			Kind: sftp.TransferFile, Name: id + ".bin", RemotePath: "/" + id + ".bin", TotalBytes: 8,
		}); err != nil {
			t.Fatal(err)
		}
	}
	// 先頭を running にする。並べ替えても running は動かない。
	if _, err := manager.UpdateJob("transfer_first01", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}

	if err := manager.MoveQueuedJob("transfer_third01", sftp.TransferMoveUp); err != nil {
		t.Fatal(err)
	}
	if order := jobIDs(t, manager); !slices.Equal(order, []string{"transfer_first01", "transfer_third01", "transfer_second1"}) {
		t.Fatalf("order after up = %v", order)
	}

	if err := manager.MoveQueuedJob("transfer_second1", sftp.TransferMoveTop); err != nil {
		t.Fatal(err)
	}
	if order := jobIDs(t, manager); !slices.Equal(order, []string{"transfer_first01", "transfer_second1", "transfer_third01"}) {
		t.Fatalf("order after top = %v", order)
	}

	if err := manager.MoveQueuedJob("transfer_first01", sftp.TransferMoveDown); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("moving a running job = %v, want %v", err, sftp.ErrTransferState)
	}
	if err := manager.MoveQueuedJob("transfer_second1", "sideways"); !errors.Is(err, sftp.ErrInvalidTransfer) {
		t.Fatalf("unknown move = %v, want %v", err, sftp.ErrInvalidTransfer)
	}
	if err := manager.MoveQueuedJob("transfer_missing1", sftp.TransferMoveUp); !errors.Is(err, sftp.ErrTransferNotFound) {
		t.Fatalf("unknown job = %v, want %v", err, sftp.ErrTransferNotFound)
	}
}

func TestTransferSettingsBoundConcurrencyAndExpireFinishedJobs(t *testing.T) {
	now := time.Date(2026, 8, 25, 0, 0, 0, 0, time.UTC)
	manager := newTestTransferManager(t, nil)
	manager.ConfigureJobs(2, func() time.Time { return now })

	for name, change := range map[string]func(*sftp.TransferSettings){
		"no concurrency":       func(settings *sftp.TransferSettings) { settings.MaxConcurrent = 0 },
		"too much concurrency": func(settings *sftp.TransferSettings) { settings.MaxConcurrent = sftp.MaxTransferConcurrency + 1 },
		"too short a clear":    func(settings *sftp.TransferSettings) { settings.ClearCompletedAfter = time.Second },
		"too long a clear": func(settings *sftp.TransferSettings) {
			settings.ClearCompletedAfter = sftp.MaxClearCompletedAfter + time.Second
		},
		"too small a threshold": func(settings *sftp.TransferSettings) {
			settings.LargeFileThresholdBytes = sftp.MinLargeFileThreshold - 1
		},
		"too large a threshold": func(settings *sftp.TransferSettings) {
			settings.LargeFileThresholdBytes = sftp.MaxLargeFileThreshold + 1
		},
		"no connection": func(settings *sftp.TransferSettings) { settings.LargeFileParallelism = 0 },
		"too many connections": func(settings *sftp.TransferSettings) {
			settings.LargeFileParallelism = sftp.MaxLargeFileParallelism + 1
		},
		"too small a chunk": func(settings *sftp.TransferSettings) { settings.LargeFileChunkBytes = sftp.MinLargeFileChunkBytes - 1 },
		"too large a chunk": func(settings *sftp.TransferSettings) { settings.LargeFileChunkBytes = sftp.MaxLargeFileChunkBytes + 1 },
		"auto reconnect without an attempt": func(settings *sftp.TransferSettings) {
			settings.AutoReconnect, settings.MaxReconnectAttempts = true, 0
		},
	} {
		invalid := sftp.DefaultTransferSettings()
		change(&invalid)
		if err := manager.SetTransferSettings(invalid); !errors.Is(err, sftp.ErrInvalidTransfer) {
			t.Fatalf("SetTransferSettings with %s = %v", name, err)
		}
	}
	if err := manager.SetTransferSettings(sftp.TransferSettings{
		MaxConcurrent: 4, ClearCompletedAfter: time.Minute,
		LargeFileThresholdBytes: 64 << 20, LargeFileParallelism: 6, LargeFileChunkBytes: 512 << 20,
	}); err != nil {
		t.Fatal(err)
	}
	if manager.MaxConcurrent() != 4 || manager.ClearCompletedAfter() != time.Minute || manager.LargeFileThreshold() != 64<<20 || manager.LargeFileParallelism() != 6 || manager.LargeFileChunkBytes() != 512<<20 {
		t.Fatalf("settings = %d, %v", manager.MaxConcurrent(), manager.ClearCompletedAfter())
	}

	if _, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_expire01", BatchID: "batch_expire01", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "done.bin", RemotePath: "/done.bin", TotalBytes: 4,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_failed01", BatchID: "batch_expire01", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "bad.bin", RemotePath: "/bad.bin", TotalBytes: 4,
	}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"transfer_expire01", "transfer_failed01"} {
		if _, err := manager.UpdateJob(id, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
			t.Fatal(err)
		}
	}
	progress := int64(4)
	if _, err := manager.UpdateJob("transfer_expire01", sftp.UpdateTransferJob{Action: sftp.TransferProgressAction, TransferredBytes: &progress}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob("transfer_expire01", sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob("transfer_failed01", sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "sftp_failed"}); err != nil {
		t.Fatal(err)
	}
	if order := jobIDs(t, manager); !slices.Equal(order, []string{"transfer_expire01", "transfer_failed01"}) {
		t.Fatalf("order before expiry = %v", order)
	}

	now = now.Add(time.Minute)
	// 完了だけが消える。失敗は原因を読む前に消えてはならない。
	if order := jobIDs(t, manager); !slices.Equal(order, []string{"transfer_failed01"}) {
		t.Fatalf("order after expiry = %v", order)
	}
}

func TestStoppedQueueLeavesWaitingJobsWaiting(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	manager.ConfigureJobs(2, nil)
	for _, id := range []string{"transfer_running1", "transfer_waiting1"} {
		if _, err := manager.CreateJob(sftp.CreateTransferJob{
			ID: id, BatchID: "batch_stopped1", Alias: "edge", Direction: sftp.TransferDownload,
			Kind: sftp.TransferFile, Name: id + ".bin", RemotePath: "/" + id + ".bin", TotalBytes: 8,
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := manager.UpdateJob("transfer_running1", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	stopped := sftp.DefaultTransferSettings()
	stopped.ProcessingStopped = true
	if err := manager.SetTransferSettings(stopped); err != nil {
		t.Fatal(err)
	}
	if !manager.ProcessingStopped() {
		t.Fatal("ProcessingStopped() = false after stopping the queue")
	}

	// 停止中は新しく始まらない。
	if _, err := manager.UpdateJob("transfer_waiting1", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); !errors.Is(err, sftp.ErrTransferLimit) {
		t.Fatalf("start while stopped = %v, want %v", err, sftp.ErrTransferLimit)
	}
	// すでに走っているものは止めない。止めたいなら pause がある。
	jobs := listJobs(t, manager)
	if len(jobs) != 2 || jobs[0].Status != sftp.TransferRunning || jobs[1].Status != sftp.TransferQueued {
		t.Fatalf("jobs = %+v", jobs)
	}

	if err := manager.SetTransferSettings(sftp.DefaultTransferSettings()); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob("transfer_waiting1", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatalf("start after resuming = %v", err)
	}
}

func jobIDs(t *testing.T, manager *sftp.TransferManager) []string {
	jobs := listJobs(t, manager)
	ids := make([]string, 0, len(jobs))
	for _, job := range jobs {
		ids = append(ids, job.ID)
	}
	return ids
}

func TestStaleRunningTransferReleasesItsSlot(t *testing.T) {
	now := time.Date(2026, 8, 25, 0, 0, 0, 0, time.UTC)
	manager := newTestTransferManager(t, nil)
	manager.ConfigureJobs(1, func() time.Time { return now })
	for _, id := range []string{"transfer_stale1", "transfer_waiting"} {
		_, err := manager.CreateJob(sftp.CreateTransferJob{
			ID: id, BatchID: "batch_stale01", Alias: "edge", Direction: sftp.TransferUpload,
			Kind: sftp.TransferFile, Name: id, RemotePath: "/" + id, TotalBytes: 10,
		})
		if err != nil {
			t.Fatal(err)
		}
	}
	if _, err := manager.UpdateJob("transfer_stale1", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	now = now.Add(3 * time.Minute)
	jobs := listJobs(t, manager)
	if jobs[0].Status != sftp.TransferFailed || jobs[0].Problem != "transfer_interrupted" {
		t.Fatalf("stale job = %+v", jobs[0])
	}
	if _, err := manager.UpdateJob("transfer_waiting", sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatalf("stale slot was not released: %v", err)
	}
}

func TestActiveDataPlaneIsNotFailedByTheStaleSweep(t *testing.T) {
	now := time.Date(2026, 8, 25, 0, 0, 0, 0, time.UTC)
	manager := newTestTransferManager(t, nil)
	manager.ConfigureJobs(1, func() time.Time { return now })
	created, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_longrun", BatchID: "batch_longrun1", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "large", RemotePath: "/large", TotalBytes: 1 << 30,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	done, err := manager.KeepJobActive(created.ID)
	if err != nil {
		t.Fatal(err)
	}
	now = now.Add(10 * time.Minute)
	if got := listJobs(t, manager)[0].Status; got != sftp.TransferRunning {
		t.Fatalf("active data plane was swept as %q", got)
	}
	done()
	now = now.Add(3 * time.Minute)
	if got := listJobs(t, manager)[0].Status; got != sftp.TransferFailed {
		t.Fatalf("inactive stale job status = %q", got)
	}
}

func TestTransferRetryCanResetNonResumableProgress(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	created, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_archive", BatchID: "batch_archive01", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFolder, Name: "logs", RemotePath: "/logs", TotalBytes: -1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	progress := int64(4096)
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferProgressAction, TransferredBytes: &progress}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "download_failed"}); err != nil {
		t.Fatal(err)
	}
	retried, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferRetryAction, ResetProgress: true})
	if err != nil || retried.TransferredBytes != 0 || retried.Attempt != 2 || retried.Status != sftp.TransferQueued {
		t.Fatalf("reset retry = %+v, %v", retried, err)
	}
}

func TestUploadDataPlaneRequiresTheRunningOwningJob(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_owner01", BatchID: "batch_owner001", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 6,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	owner := sftp.UploadTarget{Alias: input.Alias, ID: input.ID, RemotePath: input.RemotePath}
	if err := manager.AuthorizeUpload(owner, input.TotalBytes, false); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("queued authorization = %v", err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	if err := manager.AuthorizeUpload(owner, input.TotalBytes, false); err != nil {
		t.Fatalf("owner authorization = %v", err)
	}
	for _, changed := range []struct {
		alias string
		path  string
		total int64
	}{{"other", "/file", 6}, {"edge", "/other", 6}, {"edge", "/file", 7}} {
		if err := manager.AuthorizeUpload(sftp.UploadTarget{Alias: changed.alias, ID: input.ID, RemotePath: changed.path}, changed.total, false); !errors.Is(err, sftp.ErrConflict) {
			t.Fatalf("changed identity authorization = %v", err)
		}
	}
}

func TestRunningDownloadCanResetToAReplacementRevisionSize(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	created, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_replace", BatchID: "batch_replace01", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 6,
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	oldProgress := int64(3)
	if _, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferProgressAction, TransferredBytes: &oldProgress}); err != nil {
		t.Fatal(err)
	}
	zero, replacementSize := int64(0), int64(7)
	reset, err := manager.UpdateJob(created.ID, sftp.UpdateTransferJob{
		Action: sftp.TransferProgressAction, TransferredBytes: &zero, TotalBytes: &replacementSize, ResetProgress: true,
	})
	if err != nil || reset.TransferredBytes != 0 || reset.TotalBytes != replacementSize || reset.Status != sftp.TransferRunning {
		t.Fatalf("replacement reset = %+v, %v", reset, err)
	}
	const revision = `"content-sha256:replacement"`
	if _, err := manager.BeginDownload(created.ID, replacementSize, revision, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.RecordDownloadSent(created.ID, replacementSize, replacementSize, revision); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AcknowledgeDownload(created.ID, replacementSize, revision); err != nil {
		t.Fatal(err)
	}
	completed, err := manager.UpdateJobFromClient(created.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction})
	if err != nil || completed.Status != sftp.TransferCompleted || completed.TotalBytes != replacementSize {
		t.Fatalf("replacement completion = %+v, %v", completed, err)
	}
}

func TestDownloadDataPlaneRequiresTheRunningOwningJob(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_downown", BatchID: "batch_downowner", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 6,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, _, err := manager.StartDownloadDataPlane(input.ID, input.Alias, input.RemotePath, input.Kind); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("queued download authorization = %v", err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	for _, changed := range []struct {
		id, alias, path string
		kind            sftp.TransferKind
	}{
		{"transfer_missing", "edge", "/file", sftp.TransferFile},
		{input.ID, "other", "/file", sftp.TransferFile},
		{input.ID, "edge", "/other", sftp.TransferFile},
		{input.ID, "edge", "/file", sftp.TransferFolder},
	} {
		if _, _, err := manager.StartDownloadDataPlane(changed.id, changed.alias, changed.path, changed.kind); err == nil {
			t.Fatalf("changed download identity was authorized: %+v", changed)
		}
	}
	_, done, err := manager.StartDownloadDataPlane(input.ID, input.Alias, input.RemotePath, input.Kind)
	if err != nil {
		t.Fatal(err)
	}
	done()
	if _, err := manager.UpdateJobFromClient(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction}); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("early client completion = %v", err)
	}
	const revision = `"content-sha256:owner"`
	if _, err := manager.BeginDownload(input.ID, 6, revision, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.RecordDownloadSent(input.ID, 6, 6, revision); err != nil {
		t.Fatal(err)
	}
	if job, err := manager.AcknowledgeDownload(input.ID, 6, revision); err != nil || job.Status != sftp.TransferRunning {
		t.Fatalf("durable server-bounded progress = %+v, %v", job, err)
	}
	completed, err := manager.UpdateJobFromClient(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction})
	if err != nil || completed.Status != sftp.TransferCompleted {
		t.Fatalf("durable client acknowledgement = %+v, %v", completed, err)
	}
}

func TestClientCannotForgeDownloadProgressThroughFailRetryAndComplete(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_forgery", BatchID: "batch_forgery1", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 6,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJobFromClient(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	forged := int64(6)
	if _, err := manager.UpdateJobFromClient(input.ID, sftp.UpdateTransferJob{
		Action: sftp.TransferFailAction, TransferredBytes: &forged, Problem: "network",
	}); !errors.Is(err, sftp.ErrInvalidTransfer) {
		t.Fatalf("client fail progress = %v", err)
	}
	job := listJobs(t, manager)[0]
	if job.Status != sftp.TransferRunning || job.TransferredBytes != 0 {
		t.Fatalf("rejected mutation changed job: %+v", job)
	}
	if _, err := manager.UpdateJobFromClient(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction, TransferredBytes: &forged}); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("forged complete = %v", err)
	}
}

func TestDownloadProgressRequiresRevisionBoundServerSentBytesAndAllowsDurableRollback(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_durable", BatchID: "batch_durable1", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 8,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	const revision = `"content-sha256:abc"`
	if _, err := manager.BeginDownload(input.ID, 8, revision, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AcknowledgeDownload(input.ID, 1, revision); !errors.Is(err, sftp.ErrOffsetMismatch) {
		t.Fatalf("ack beyond sent = %v", err)
	}
	if _, err := manager.RecordDownloadSent(input.ID, 6, 8, revision); err != nil {
		t.Fatal(err)
	}
	acked, err := manager.AcknowledgeDownload(input.ID, 4, revision)
	if err != nil || acked.TransferredBytes != 4 {
		t.Fatalf("durable ack = %+v, %v", acked, err)
	}
	rolledBack, err := manager.AcknowledgeDownload(input.ID, 2, revision)
	if err != nil || rolledBack.TransferredBytes != 2 {
		t.Fatalf("durable rollback = %+v, %v", rolledBack, err)
	}
	if _, err := manager.BeginDownload(input.ID, 8, revision, 2); err != nil {
		t.Fatalf("resume from durable offset = %v", err)
	}
	if _, err := manager.AcknowledgeDownload(input.ID, 2, `"other"`); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("wrong revision ack = %v", err)
	}
}

// The terminal's preview downloads a file it never listed, so it queues the
// download with an unknown size; the engine learns the size when it starts
// sending, and the download completes like any other.
func TestFileDownloadQueuedWithoutASizeLearnsItAndCompletes(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_unsized", BatchID: "batch_unsized", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: -1,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	const revision = `"content-sha256:unsized"`
	begun, err := manager.BeginDownload(input.ID, 8, revision, 0)
	if err != nil || begun.TotalBytes != 8 {
		t.Fatalf("begin = %+v, %v", begun, err)
	}
	if _, err := manager.RecordDownloadSent(input.ID, 8, 8, revision); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AcknowledgeDownload(input.ID, 8, revision); err != nil {
		t.Fatal(err)
	}
	completed, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction})
	if err != nil || completed.Status != sftp.TransferCompleted {
		t.Fatalf("complete = %+v, %v", completed, err)
	}
}

func TestRefusedDownloadBeginKeepsTheDurableCheckpoint(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_refusebg", BatchID: "batch_refusebg", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 8,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	const revision = `"content-sha256:kept"`
	if _, err := manager.BeginDownload(input.ID, 8, revision, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.RecordDownloadSent(input.ID, 6, 8, revision); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AcknowledgeDownload(input.ID, 4, revision); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.BeginDownload(input.ID, 8, `"content-sha256:other"`, 4); !errors.Is(err, sftp.ErrOffsetMismatch) {
		t.Fatalf("resume against another revision = %v", err)
	}
	jobs, err := manager.ListJobs()
	if err != nil || len(jobs) != 1 || jobs[0].TransferredBytes != 4 || jobs[0].DownloadRevision != revision {
		t.Fatalf("refused begin changed the ledger: %+v, %v", jobs, err)
	}
	if _, err := manager.BeginDownload(input.ID, 8, revision, 4); err != nil {
		t.Fatalf("resume from the kept checkpoint = %v", err)
	}
}

func TestCompleteDownloadVerificationCannotManufactureSentBytes(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	input := sftp.CreateTransferJob{
		ID: "transfer_verifyno", BatchID: "batch_verifyno1", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "file", RemotePath: "/file", TotalBytes: 8,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	const revision = `"content-sha256:verify"`
	if _, err := manager.BeginDownload(input.ID, 8, revision, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.VerifyDownloadComplete(input.ID, 8, revision); !errors.Is(err, sftp.ErrOffsetMismatch) {
		t.Fatalf("verify without sent evidence = %v", err)
	}
	if _, err := manager.RecordDownloadSent(input.ID, 8, 8, revision); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.VerifyDownloadComplete(input.ID, 8, revision); err != nil {
		t.Fatalf("verify after full send = %v", err)
	}
}

func TestTransferQueueHasAHardLimitWhenNothingCanBeEvicted(t *testing.T) {
	manager := newTestTransferManager(t, nil)
	for index := 0; index < 200; index++ {
		id := fmt.Sprintf("transfer_%08d", index)
		if _, err := manager.CreateJob(sftp.CreateTransferJob{
			ID: id, BatchID: "batch_capacity1", Alias: "edge", Direction: sftp.TransferDownload,
			Kind: sftp.TransferFile, Name: id, RemotePath: "/" + id, TotalBytes: 1,
		}); err != nil {
			t.Fatalf("create %d: %v", index, err)
		}
	}
	if _, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_overflow", BatchID: "batch_capacity1", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "overflow", RemotePath: "/overflow", TotalBytes: 1,
	}); !errors.Is(err, sftp.ErrTransferLimit) {
		t.Fatalf("overflow = %v", err)
	}
}

func TestAQueueFullOfCompletedUploadsAdmitsANewJobWithoutReachingTheHost(t *testing.T) {
	// The CLI's `sshc sftp put` leaves one completed upload per file in the
	// queue. Once two hundred have accumulated, admitting the next job evicts
	// one of them, and a completed upload holds no part file on the host, so
	// the eviction must not depend on that host still being reachable.
	opens := 0
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
		opens++
		return nil, errors.New("host unreachable")
	}})
	for index := 0; index < 200; index++ {
		id := fmt.Sprintf("put_%08d", index)
		if _, err := manager.CreateJob(sftp.CreateTransferJob{
			ID: id, BatchID: "batch_" + id, Alias: "gone", Direction: sftp.TransferUpload,
			Kind: sftp.TransferFile, Name: id, RemotePath: "/remote/" + id, TotalBytes: 1,
		}); err != nil {
			t.Fatalf("create %d: %v", index, err)
		}
		if _, err := manager.UpdateJob(id, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
			t.Fatalf("start %d: %v", index, err)
		}
		completed := int64(1)
		if _, err := manager.UpdateJob(id, sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction, TransferredBytes: &completed}); err != nil {
			t.Fatalf("complete %d: %v", index, err)
		}
	}
	admitted := sftp.CreateTransferJob{
		ID: "put_next", BatchID: "batch_next", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "next", RemotePath: "/remote/next", TotalBytes: 1,
	}
	if _, err := manager.CreateJob(admitted); err != nil {
		t.Fatalf("a completed upload blocked admission: %v", err)
	}
	if opens != 0 {
		t.Fatalf("evicting a completed upload opened %d connections", opens)
	}
	jobs := listJobs(t, manager)
	if len(jobs) != 200 || jobs[len(jobs)-1].ID != admitted.ID {
		t.Fatalf("jobs after admission = %d, last %q", len(jobs), jobs[len(jobs)-1].ID)
	}
}

func TestAQueueFullOfUploadsThatLeftNoPartAdmitsANewJobWithoutReachingTheHost(t *testing.T) {
	// Only a failed upload that recorded its part can leave one on the host. A
	// cancelled upload had its part removed before it became cancelled, and a
	// failed one that never prepared a part has none, so evicting either must
	// not depend on the host still being reachable.
	const retainedJobs = 200
	stops := map[string]func(t *testing.T, manager *sftp.TransferManager, input sftp.CreateTransferJob){
		"cancelled after preparing its part": func(t *testing.T, manager *sftp.TransferManager, input sftp.CreateTransferJob) {
			if _, err := manager.StartOwned(t.Context(), input.Alias, input.ID, input.RemotePath, sftp.StartUploadOptions{Size: input.TotalBytes}); err != nil {
				t.Fatal(err)
			}
			if err := manager.CancelOwned(t.Context(), input.Alias, input.ID, input.RemotePath); err != nil {
				t.Fatal(err)
			}
		},
		"failed before preparing its part": func(t *testing.T, manager *sftp.TransferManager, input sftp.CreateTransferJob) {
			if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "connection_lost"}); err != nil {
				t.Fatal(err)
			}
		},
	}
	for name, stop := range stops {
		t.Run(name, func(t *testing.T) {
			remote := remoteWith(map[string]node{"/remote": directory("remote")})
			var unreachable atomic.Bool
			var opensWhileUnreachable atomic.Int64
			manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
				if unreachable.Load() {
					opensWhileUnreachable.Add(1)
					return nil, errors.New("host unreachable")
				}
				return remote, nil
			}})
			for index := range retainedJobs {
				id := fmt.Sprintf("put_%08d", index)
				input := sftp.CreateTransferJob{
					ID: id, BatchID: "batch_" + id, Alias: "edge", Direction: sftp.TransferUpload,
					Kind: sftp.TransferFile, Name: id, RemotePath: "/remote/" + id, TotalBytes: 1,
				}
				if _, err := manager.CreateJob(input); err != nil {
					t.Fatalf("create %d: %v", index, err)
				}
				if _, err := manager.UpdateJob(id, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
					t.Fatalf("start %d: %v", index, err)
				}
				stop(t, manager, input)
			}
			unreachable.Store(true)
			admitted := sftp.CreateTransferJob{
				ID: "put_next", BatchID: "batch_next", Alias: "edge", Direction: sftp.TransferUpload,
				Kind: sftp.TransferFile, Name: "next", RemotePath: "/remote/next", TotalBytes: 1,
			}
			if _, err := manager.CreateJob(admitted); err != nil {
				t.Fatalf("an upload that left no part blocked admission: %v", err)
			}
			if opens := opensWhileUnreachable.Load(); opens != 0 {
				t.Fatalf("evicting an upload that left no part opened %d connections", opens)
			}
			jobs := listJobs(t, manager)
			if len(jobs) != retainedJobs || jobs[len(jobs)-1].ID != admitted.ID {
				t.Fatalf("jobs after admission = %d, last %q", len(jobs), jobs[len(jobs)-1].ID)
			}
		})
	}
}

func TestEvictingAFailedUploadCleansItsOrphanPart(t *testing.T) {
	remote := remoteWith(map[string]node{"/remote": directory("remote")})
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	input := sftp.CreateTransferJob{
		ID: "transfer_orphan1", BatchID: "batch_orphan001", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "orphan.bin", RemotePath: "/remote/orphan.bin", TotalBytes: 4,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	started, err := manager.StartOwned(t.Context(), input.Alias, input.ID, input.RemotePath, sftp.StartUploadOptions{Size: 4})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AppendOwned(t.Context(), sftp.UploadAppend{Target: sftp.UploadTarget{Alias: input.Alias, ID: input.ID, RemotePath: input.RemotePath}, Offset: 0, Total: 4, Contents: []byte("part")}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "connection_lost"}); err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 199; index++ {
		id := fmt.Sprintf("transfer_keep%03d", index)
		if _, err := manager.CreateJob(sftp.CreateTransferJob{
			ID: id, BatchID: "batch_orphan001", Alias: "edge", Direction: sftp.TransferDownload,
			Kind: sftp.TransferFile, Name: id, RemotePath: "/" + id, TotalBytes: 1,
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_newslot", BatchID: "batch_orphan001", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "new", RemotePath: "/new", TotalBytes: 1,
	}); err != nil {
		t.Fatal(err)
	}
	for candidate := range remote.nodes {
		if strings.Contains(candidate, started.ID) {
			t.Fatalf("evicted upload part remains at %q", candidate)
		}
	}
}

func TestFailedEvictionCleanupKeepsARetryableTombstone(t *testing.T) {
	remote := remoteWith(map[string]node{"/remote": directory("remote")})
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	orphan := sftp.CreateTransferJob{
		ID: "transfer_tombstone", BatchID: "batch_tombstone", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "orphan.bin", RemotePath: "/remote/orphan.bin", TotalBytes: 4,
	}
	if _, err := manager.CreateJob(orphan); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(orphan.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.StartOwned(t.Context(), orphan.Alias, orphan.ID, orphan.RemotePath, sftp.StartUploadOptions{Size: 4}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AppendOwned(t.Context(), sftp.UploadAppend{Target: sftp.UploadTarget{Alias: orphan.Alias, ID: orphan.ID, RemotePath: orphan.RemotePath}, Offset: 0, Total: 4, Contents: []byte("part")}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(orphan.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "network"}); err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 199; index++ {
		id := fmt.Sprintf("transfer_tomb%03d", index)
		if _, err := manager.CreateJob(sftp.CreateTransferJob{ID: id, BatchID: orphan.BatchID, Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: id, RemotePath: "/" + id, TotalBytes: 1}); err != nil {
			t.Fatal(err)
		}
	}
	input := sftp.CreateTransferJob{ID: "transfer_aftertomb", BatchID: orphan.BatchID, Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: "new", RemotePath: "/new", TotalBytes: 1}
	remote.removeErr = errors.New("cleanup unavailable")
	if _, err := manager.CreateJob(input); !errors.Is(err, sftp.ErrTransferLimit) {
		t.Fatalf("admission with failed cleanup = %v", err)
	}
	jobs := listJobs(t, manager)
	if len(jobs) != 200 {
		t.Fatalf("jobs after failed cleanup = %d", len(jobs))
	}
	foundTombstone := false
	for _, job := range jobs {
		if job.ID == orphan.ID {
			foundTombstone = job.Problem == sftp.CleanupPendingProblem
		}
		if job.ID == input.ID {
			t.Fatal("new job was admitted before orphan cleanup")
		}
	}
	if !foundTombstone {
		t.Fatal("cleanup tombstone was forgotten")
	}
	if _, err := manager.UpdateJobFromClient(orphan.ID, sftp.UpdateTransferJob{Action: sftp.TransferRetryAction}); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("client cleared cleanup tombstone = %v", err)
	}
	remote.removeErr = nil
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	for _, job := range listJobs(t, manager) {
		if job.ID == orphan.ID {
			t.Fatal("cleanup tombstone remains after retry")
		}
	}
	part := "/remote/.orphan.bin.sshc-upload-transfer_tombstone.part"
	if _, err := remote.Lstat(part); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("orphan part remains after retry: %v", err)
	}
}

func TestFailedCleanupTombstoneDoesNotBlockSafeDownloadEviction(t *testing.T) {
	remote := remoteWith(map[string]node{"/remote": directory("remote")})
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	orphan := sftp.CreateTransferJob{
		ID: "transfer_safeevict", BatchID: "batch_safeevict", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "orphan.bin", RemotePath: "/remote/orphan.bin", TotalBytes: 4,
	}
	if _, err := manager.CreateJob(orphan); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(orphan.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.StartOwned(t.Context(), orphan.Alias, orphan.ID, orphan.RemotePath, sftp.StartUploadOptions{Size: 4}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.AppendOwned(t.Context(), sftp.UploadAppend{Target: sftp.UploadTarget{Alias: orphan.Alias, ID: orphan.ID, RemotePath: orphan.RemotePath}, Offset: 0, Total: 4, Contents: []byte("part")}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(orphan.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "network"}); err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 199; index++ {
		id := fmt.Sprintf("transfer_safe%03d", index)
		if _, err := manager.CreateJob(sftp.CreateTransferJob{ID: id, BatchID: orphan.BatchID, Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: id, RemotePath: "/" + id, TotalBytes: 1}); err != nil {
			t.Fatal(err)
		}
	}
	remote.removeErr = errors.New("cleanup unavailable")
	first := sftp.CreateTransferJob{ID: "transfer_blocked1", BatchID: orphan.BatchID, Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: "blocked", RemotePath: "/blocked", TotalBytes: 1}
	if _, err := manager.CreateJob(first); !errors.Is(err, sftp.ErrTransferLimit) {
		t.Fatalf("initial failed cleanup = %v", err)
	}
	if _, err := manager.UpdateJobFromClient("transfer_safe000", sftp.UpdateTransferJob{Action: sftp.TransferCancelAction}); err != nil {
		t.Fatal(err)
	}
	removals := len(remote.removals)
	admitted := sftp.CreateTransferJob{ID: "transfer_admitted", BatchID: orphan.BatchID, Alias: "other", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: "admitted", RemotePath: "/admitted", TotalBytes: 1}
	if _, err := manager.CreateJob(admitted); err != nil {
		t.Fatalf("safe terminal eviction was blocked by tombstone: %v", err)
	}
	if len(remote.removals) != removals {
		t.Fatal("cleanup tombstone was retried before a network-free eviction")
	}
	jobs := listJobs(t, manager)
	if len(jobs) != 200 {
		t.Fatalf("jobs after safe eviction = %d", len(jobs))
	}
	foundTombstone, foundAdmitted := false, false
	for _, job := range jobs {
		if job.ID == orphan.ID {
			foundTombstone = job.Problem == sftp.CleanupPendingProblem
		}
		foundAdmitted = foundAdmitted || job.ID == admitted.ID
	}
	if !foundTombstone || !foundAdmitted {
		t.Fatalf("tombstone/admitted = %v/%v", foundTombstone, foundAdmitted)
	}
}

func TestEvictionNetworkCleanupDoesNotHoldTheJobsMutex(t *testing.T) {
	remote := remoteWith(map[string]node{"/remote": directory("remote")})
	cleanupStarted := make(chan struct{})
	releaseCleanup := make(chan struct{})
	remote.removeHook = func(string) {
		select {
		case <-cleanupStarted:
		default:
			close(cleanupStarted)
		}
		<-releaseCleanup
	}
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	input := sftp.CreateTransferJob{
		ID: "transfer_evictio", BatchID: "batch_eviction1", Alias: "edge", Direction: sftp.TransferUpload,
		Kind: sftp.TransferFile, Name: "old", RemotePath: "/remote/old", TotalBytes: 1,
	}
	if _, err := manager.CreateJob(input); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.StartOwned(t.Context(), input.Alias, input.ID, input.RemotePath, sftp.StartUploadOptions{Size: 1}); err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(input.ID, sftp.UpdateTransferJob{Action: sftp.TransferFailAction, Problem: "network"}); err != nil {
		t.Fatal(err)
	}
	for index := 0; index < 199; index++ {
		id := fmt.Sprintf("transfer_lock%03d", index)
		if _, err := manager.CreateJob(sftp.CreateTransferJob{ID: id, BatchID: "batch_eviction1", Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: id, RemotePath: "/" + id, TotalBytes: 1}); err != nil {
			t.Fatal(err)
		}
	}
	created := make(chan error, 1)
	go func() {
		_, err := manager.CreateJob(sftp.CreateTransferJob{ID: "transfer_locknew", BatchID: "batch_eviction1", Alias: "edge", Direction: sftp.TransferDownload, Kind: sftp.TransferFile, Name: "new", RemotePath: "/new", TotalBytes: 1})
		created <- err
	}()
	<-cleanupStarted
	listed := make(chan struct{})
	go func() { _, _ = manager.ListJobs(); close(listed) }()
	select {
	case <-listed:
	case <-time.After(250 * time.Millisecond):
		t.Fatal("ListJobs blocked on eviction network cleanup")
	}
	close(releaseCleanup)
	if err := <-created; err != nil {
		t.Fatal(err)
	}
}
