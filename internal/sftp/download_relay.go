package sftp

import (
	"context"
	"crypto/sha256"
	"errors"
	"io"
)

// ErrDownloadNeedsSpool は、その download を中継できず、spool から答える必要があることを表す。
// 並列の range で取る download は、届く順が前後するので中継できない。
var ErrDownloadNeedsSpool = errors.New("the download is read in ranges and needs the spool")

// RelayedDownload は、リモートのファイルを spool へ書かずに、読みながら1つの答えへ送る download。
//
// 答えを送り始める時点では内容のハッシュが分からないので、Revision は読む前のメタデータから作る。
// 内容の revision は Send が送り終えてから返す。途中からの取得はできない（続きを別の答えで
// 送ると、同じ大きさ・同じ更新日時で置き換わったファイルを前半へ継いでしまう）。
type RelayedDownload struct {
	manager *TransferManager
	jobID   string
	source  *downloadSource
	// pinned は、Begin が job に結びつけた revision（答えの ETag）。
	pinned string
	// failure が nil でなければ、接続は読みかけで止まっているので使い回さない。
	failure  error
	Size     int64
	Revision string
}

// OpenOwnedRelay は、job の download を中継するために接続を開き、ファイルを確かめる。
// 並列の range で取る download には ErrDownloadNeedsSpool を返し、接続を残さない。
func (m *TransferManager) OpenOwnedRelay(ctx context.Context, id, alias, remotePath string) (*RelayedDownload, error) {
	if m.isClosed() {
		return nil, ErrUnavailable
	}
	threshold, parallelism, chunkBytes, err := m.transferSplitSettings(id)
	if err != nil {
		return nil, err
	}
	source, err := m.Service.openDownloadSource(ctx, alias, remotePath)
	if err != nil {
		return nil, err
	}
	split := DownloadRequest{Alias: alias, SplitThreshold: threshold, SplitParallelism: parallelism, SplitChunkBytes: chunkBytes}
	if m.Service.rangedParallelism(source.remote, split, source.before.Size()) > 1 {
		closeTransferRemote(source.remote, nil)
		return nil, ErrDownloadNeedsSpool
	}
	return &RelayedDownload{
		manager: m, jobID: id, source: source,
		Size: source.before.Size(), Revision: metadataRevision(source.before),
	}, nil
}

// Begin は、job をこの答えの revision（ETag）に結びつける（BeginDownload）。同じ書き換えで、
// 送った内容をまだ確かめ終えていないと記す。答えのヘッダーを書く前に断れるように、Send と
// 分けてある。
func (relay *RelayedDownload) Begin(revision string) error {
	beginning := downloadBeginning{id: relay.jobID, total: relay.Size, revision: revision, relayed: true}
	if _, err := relay.manager.beginDownload(beginning); err != nil {
		return err
	}
	relay.pinned = revision
	return nil
}

// confirmRelay は、revision に結びついた中継の download が、送った内容を確かめ終えたと記す。
func (m *TransferManager) confirmRelay(id, revision string) error {
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	record := m.jobs[id]
	if record == nil {
		return ErrTransferNotFound
	}
	if record.job.Status != TransferRunning || record.revision != revision {
		return ErrTransferState
	}
	record.relayUnverified = false
	return nil
}

// Send は、リモートのファイルを読みながら destination へ送り、送った内容の revision を返す。
// 送り終えてから、ファイルが読む前と同じものかを確かめる。確かめ終えるまで、job は最後までの
// 受け取りの報告を受け付けない（トレーラーを読めない受け取り側が、止めた答えを保存しないように）。written は destination が受け取った
// 大きさで、0 でなければ答えは始まっていて、エラーは答えを打ち切ることしかできない。
func (relay *RelayedDownload) Send(ctx context.Context, destination io.Writer) (contentRevision string, written int64, err error) {
	defer func() { relay.failure = err }()
	manager, source := relay.manager, relay.source
	digest := sha256.New()
	sent := &sentRecordingWriter{destination: destination, recordSent: func(sent int64) error {
		_, err := manager.RecordDownloadSent(relay.jobID, sent, relay.Size, relay.pinned)
		return err
	}}
	if relay.Size > 0 {
		manager.resetDownloadParts(relay.jobID)
		output := io.MultiWriter(sent, digest)
		progress := func(part DownloadPartProgress) { manager.recordDownloadPart(relay.jobID, part) }
		if _, err := manager.Service.copyDownloadSequential(ctx, source.remote, source.path, output, relay.Size, progress); err != nil {
			return "", sent.written, err
		}
	}
	if err := source.unchangedSince(sent.written); err != nil {
		return "", sent.written, err
	}
	if err := sent.recordSent(sent.written); err != nil {
		return "", sent.written, err
	}
	if err := manager.confirmRelay(relay.jobID, relay.pinned); err != nil {
		return "", sent.written, err
	}
	return ContentRevisionOf(digest), sent.written, nil
}

// Close は接続を返す。Send が途中で止まった接続は捨てる。
func (relay *RelayedDownload) Close() {
	closeTransferRemote(relay.source.remote, relay.failure)
}
