package sftp_test

import (
	"bytes"
	"context"
	"crypto/sha256"
	"errors"
	"io"
	"strconv"
	"testing"
	"time"

	"sshc/internal/sftp"
)

// relayedDownloadJob は、remote の /small.bin を取る download job を始め、spool を使わない
// 中継を開く。download の受け口が答える前にそろえるものと同じ。
func relayedDownloadJob(t *testing.T, remote sftp.Remote) (*sftp.TransferManager, string, *sftp.RelayedDownload) {
	t.Helper()
	root := t.TempDir()
	manager := sftp.NewTransferManager(&sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
		return remote, nil
	}}, root)
	t.Cleanup(func() { _ = manager.Close() })
	input := startDownloadJob(t, manager, "transfer_relay0001")
	relay, err := manager.OpenOwnedRelay(t.Context(), input.ID, input.Alias, input.RemotePath)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(relay.Close)
	return manager, root, relay
}

func contentRevisionOf(contents string) string {
	digest := sha256.New()
	_, _ = io.WriteString(digest, contents)
	return sftp.ContentRevisionOf(digest)
}

func TestARelayedDownloadSendsTheRemoteFileWithoutWritingASpoolFile(t *testing.T) {
	remote := remoteWith(map[string]node{"/small.bin": file("small.bin", "data", 0o600)})
	manager, root, relay := relayedDownloadJob(t, remote)
	revision := strconv.Quote(relay.Revision)
	if err := relay.Begin(revision); err != nil {
		t.Fatal(err)
	}

	var body bytes.Buffer
	contentRevision, written, err := relay.Send(t.Context(), &body)
	if err != nil || written != 4 || body.String() != "data" {
		t.Fatalf("Send() = %d, %v with body %q, want the 4 bytes of %q", written, err, body.String(), "data")
	}
	if want := contentRevisionOf("data"); contentRevision != want {
		t.Fatalf("content revision = %q, want %q", contentRevision, want)
	}
	if directories := spoolDirectories(t, root); len(directories) != 0 {
		t.Fatalf("spool directories after a relayed download = %v, want none", directories)
	}

	// 受け取った側は、今までどおり、答えの revision で受け取った分を報告して終える。
	if _, err := manager.AcknowledgeDownload("transfer_relay0001", written, revision); err != nil {
		t.Fatalf("checkpoint after a relayed download = %v", err)
	}
	completed, err := manager.UpdateJob("transfer_relay0001", sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction})
	if err != nil || completed.Status != sftp.TransferCompleted {
		t.Fatalf("complete after a relayed download = %q, %v", completed.Status, err)
	}
}

func TestARelayedDownloadOfAnEmptyFileSendsNothingAndStillNamesItsContents(t *testing.T) {
	remote := remoteWith(map[string]node{"/small.bin": file("small.bin", "", 0o600)})
	_, _, relay := relayedDownloadJob(t, remote)
	if err := relay.Begin(strconv.Quote(relay.Revision)); err != nil {
		t.Fatal(err)
	}

	var body bytes.Buffer
	contentRevision, written, err := relay.Send(t.Context(), &body)
	if err != nil || written != 0 || body.Len() != 0 {
		t.Fatalf("Send() = %d, %v with body %q, want nothing", written, err, body.String())
	}
	if want := contentRevisionOf(""); contentRevision != want {
		t.Fatalf("content revision = %q, want %q", contentRevision, want)
	}
}

func TestARelayedDownloadOfAFileReplacedWhileItIsSentEndsWithAConflict(t *testing.T) {
	remote := remoteWith(map[string]node{"/small.bin": file("small.bin", "data", 0o600)})
	// 開いたあとに、同じ大きさで更新日時だけ違うファイルへ置き換わる。
	remote.openHook = func(candidate string) {
		replaced := remote.nodes[candidate]
		replaced.modTime = replaced.modTime.Add(time.Hour)
		remote.nodes[candidate] = replaced
	}
	_, _, relay := relayedDownloadJob(t, remote)
	if err := relay.Begin(strconv.Quote(relay.Revision)); err != nil {
		t.Fatal(err)
	}

	contentRevision, _, err := relay.Send(t.Context(), io.Discard)
	if !errors.Is(err, sftp.ErrConflict) || contentRevision != "" {
		t.Fatalf("Send() of a replaced file = %q, %v, want no revision and %v", contentRevision, err, sftp.ErrConflict)
	}
}

func TestADownloadReadInRangesIsNotRelayed(t *testing.T) {
	contents, fake := largeDownloadFixture()
	remote := &rangedFake{fakeRemote: fake}
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	job := splitDownloadJob(t, manager, contents, 2)

	relay, err := manager.OpenOwnedRelay(t.Context(), job.ID, job.Alias, job.RemotePath)
	if !errors.Is(err, sftp.ErrDownloadNeedsSpool) || relay != nil {
		t.Fatalf("OpenOwnedRelay() of a split download = %v, %v, want %v", relay, err, sftp.ErrDownloadNeedsSpool)
	}

	// 断られた要求は、今までどおり spool から答えられる。
	prepared, err := manager.PrepareOwnedDownload(t.Context(), job.ID, job.Alias, job.RemotePath)
	if err != nil {
		t.Fatal(err)
	}
	defer prepared.Close()
	if !bytes.Equal(downloadedBytes(t, prepared), contents) {
		t.Fatal("the spooled download differs from the remote file")
	}
}

func TestARelayedDownloadIsRefusedForAJobThatIsNotRunning(t *testing.T) {
	remote := remoteWith(map[string]node{"/small.bin": file("small.bin", "data", 0o600)})
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	if _, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_relayidle", BatchID: "batch_relayidle", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "small.bin", RemotePath: "/small.bin", TotalBytes: 4,
	}); err != nil {
		t.Fatal(err)
	}
	relay, err := manager.OpenOwnedRelay(t.Context(), "transfer_relayidle", "edge", "/small.bin")
	if err != nil {
		t.Fatal(err)
	}
	defer relay.Close()
	if err := relay.Begin(strconv.Quote(relay.Revision)); !errors.Is(err, sftp.ErrTransferState) {
		t.Fatalf("Begin() for a queued job = %v, want %v", err, sftp.ErrTransferState)
	}
}

func TestARelayStoppedAfterAllItsBytesCannotBeCheckpointedToTheEndOrCompleted(t *testing.T) {
	remote := remoteWith(map[string]node{"/small.bin": file("small.bin", "data", 0o600)})
	remote.openHook = func(candidate string) {
		replaced := remote.nodes[candidate]
		replaced.modTime = replaced.modTime.Add(time.Hour)
		remote.nodes[candidate] = replaced
	}
	manager, _, relay := relayedDownloadJob(t, remote)
	revision := strconv.Quote(relay.Revision)
	if err := relay.Begin(revision); err != nil {
		t.Fatal(err)
	}
	// 受け取る側には全部のバイトが届くが、sshc エンジンは送り終えたあとにファイルが変わったと知る。
	var body bytes.Buffer
	if _, written, err := relay.Send(t.Context(), &body); !errors.Is(err, sftp.ErrConflict) || written != 4 {
		t.Fatalf("Send() of a replaced file = %d, %v, want all 4 bytes and %v", written, err, sftp.ErrConflict)
	}

	// トレーラーを読めない受け取り側（ブラウザ）も、受け取った分を最後まで報告できない。
	if _, err := manager.AcknowledgeDownload("transfer_relay0001", 4, revision); !errors.Is(err, sftp.ErrConflict) {
		t.Fatalf("checkpoint to the end of a stopped relay = %v, want %v", err, sftp.ErrConflict)
	}
	if _, err := manager.UpdateJobFromClient("transfer_relay0001", sftp.UpdateTransferJob{Action: sftp.TransferCompleteAction}); err == nil {
		t.Fatal("a stopped relay was completed")
	}
}

func TestARelayInProgressAcceptsCheckpointsShortOfTheEnd(t *testing.T) {
	contents, fake := largeDownloadFixture()
	remote := chunkedReadRemote{fake}
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	job := splitDownloadJob(t, manager, contents, 1)
	relay, err := manager.OpenOwnedRelay(t.Context(), job.ID, job.Alias, job.RemotePath)
	if err != nil {
		t.Fatal(err)
	}
	defer relay.Close()
	revision := strconv.Quote(relay.Revision)
	if err := relay.Begin(revision); err != nil {
		t.Fatal(err)
	}
	// 受け取る側は、本文を受け取っている途中にも、受け取った分を報告する。
	var received int64
	var checkpointErr error
	checkpoints := 0
	destination := writerFunc(func(written []byte) (int, error) {
		if received > 0 && checkpoints == 0 {
			checkpoints++
			_, checkpointErr = manager.AcknowledgeDownload(job.ID, received, revision)
		}
		received += int64(len(written))
		return len(written), nil
	})
	if _, _, err := relay.Send(t.Context(), destination); err != nil {
		t.Fatal(err)
	}
	if checkpoints != 1 || checkpointErr != nil {
		t.Fatalf("checkpoints short of the end = %d, %v, want one accepted", checkpoints, checkpointErr)
	}
}

// chunkedReadRemote は、ファイルを何回かの読み取りに分けて渡すリモート。
type chunkedReadRemote struct{ *fakeRemote }

func (remote chunkedReadRemote) Open(candidate string) (io.ReadCloser, error) {
	file, err := remote.fakeRemote.Open(candidate)
	if err != nil {
		return nil, err
	}
	// io.Reader だけを見せると、読む側は一度に全部を受け取れず、自分のバッファの大きさずつ読む。
	return io.NopCloser(struct{ io.Reader }{file}), nil
}

type writerFunc func([]byte) (int, error)

func (write writerFunc) Write(contents []byte) (int, error) { return write(contents) }

func TestTheEngineWideSplitSettingDoesNotSplitADownload(t *testing.T) {
	contents, fake := largeDownloadFixture()
	remote := &rangedFake{fakeRemote: fake}
	manager := newTestTransferManager(t, &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }})
	settings := sftp.DefaultTransferSettings()
	settings.LargeFileThresholdBytes, settings.LargeFileParallelism = sftp.MinLargeFileThreshold, 4
	if err := manager.SetTransferSettings(settings); err != nil {
		t.Fatal(err)
	}
	// 分割を自分で頼んでいない download は、全体の設定が並列でも、1接続で中継される。
	job, err := manager.CreateJob(sftp.CreateTransferJob{
		ID: "transfer_nosplit01", BatchID: "batch_nosplit01", Alias: "edge", Direction: sftp.TransferDownload,
		Kind: sftp.TransferFile, Name: "large.bin", RemotePath: "/large.bin", TotalBytes: int64(len(contents)),
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := manager.UpdateJob(job.ID, sftp.UpdateTransferJob{Action: sftp.TransferStartAction}); err != nil {
		t.Fatal(err)
	}
	relay, err := manager.OpenOwnedRelay(t.Context(), job.ID, job.Alias, job.RemotePath)
	if err != nil {
		t.Fatalf("OpenOwnedRelay() under an engine-wide split setting = %v", err)
	}
	relay.Close()
}
