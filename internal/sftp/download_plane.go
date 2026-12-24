package sftp

import (
	"context"
	"os"
	"time"
)

// PrepareOwnedDownload caches the immutable local spool by job so a network
// retry reuses the exact same representation instead of downloading and
// hashing the remote file again. Callers receive independent file handles.
func (m *TransferManager) PrepareOwnedDownload(ctx context.Context, id, alias, remotePath string) (*PreparedDownload, error) {
	return m.prepareOwnedSpool(id, func(directory string) (*PreparedDownload, int64, error) {
		var reserved int64
		m.resetDownloadParts(id)
		threshold, parallelism, chunkBytes, err := m.transferSplitSettings(id)
		if err != nil {
			return nil, 0, err
		}
		prepared, err := m.Service.prepareDownload(ctx, DownloadRequest{
			Alias: alias, RemotePath: remotePath, TemporaryDirectory: directory,
			Reserve: func(size int64) error {
				if err := m.spool.ensureSpace(directory, size); err != nil {
					return err
				}
				if err := m.spool.reserve(size); err != nil {
					return err
				}
				reserved = size
				return nil
			},
			SplitThreshold: threshold, SplitParallelism: parallelism, SplitChunkBytes: chunkBytes,
			Progress: func(part DownloadPartProgress) { m.recordDownloadPart(id, part) },
		})
		if err != nil {
			if reserved > 0 {
				m.spool.release(reserved)
			}
			return nil, 0, err
		}
		return prepared, reserved, nil
	})
}

func (m *TransferManager) resetDownloadParts(id string) {
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	if record := m.jobs[id]; record != nil {
		record.job.DownloadParts = nil
	}
}

func (m *TransferManager) recordDownloadPart(id string, part DownloadPartProgress) {
	if part.Index < 0 || part.Index >= MaxLargeFileParallelism || part.TotalBytes < 0 ||
		part.TransferredBytes < 0 || part.TransferredBytes > part.TotalBytes {
		return
	}
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	record := m.jobs[id]
	if record == nil || record.job.Direction != TransferDownload || record.job.Status != TransferRunning {
		return
	}
	for len(record.job.DownloadParts) <= part.Index {
		record.job.DownloadParts = append(record.job.DownloadParts, DownloadPartProgress{Index: len(record.job.DownloadParts)})
	}
	record.job.DownloadParts[part.Index] = part
}

// transferSplitSettings は、download を並列の range で取る条件を返す。並列の数は、その download が
// 自分で頼んだ値だけを使い、sshc エンジン全体の設定は使わない。1接続なら spool へ書かずに
// 中継できるので、頼まれない限り分割しない。
func (m *TransferManager) transferSplitSettings(id string) (int64, int, int64, error) {
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	m.initializeJobsLocked()
	record := m.jobs[id]
	if record == nil {
		return 0, 0, 0, ErrTransferNotFound
	}
	split := m.largeFileSplitLocked(record.job)
	return split.threshold, max(1, record.job.LargeFileParallelism), split.chunkBytes, nil
}

func (m *TransferManager) PrepareOwnedArchive(ctx context.Context, id, alias, remotePath string) (*PreparedDownload, error) {
	return m.prepareOwnedSpool(id, func(directory string) (*PreparedDownload, int64, error) {
		patterns, err := m.jobExclusions(id)
		if err != nil {
			return nil, 0, err
		}
		service := *m.Service
		service.selectedExclusions = patterns
		limit, err := m.spool.archiveLimit(directory)
		if err != nil {
			return nil, 0, err
		}
		if err := m.spool.reserve(maxArchiveSpoolBytes); err != nil {
			return nil, 0, err
		}
		prepared, err := service.prepareArchive(ctx, alias, remotePath, directory, limit)
		if err != nil {
			m.spool.release(maxArchiveSpoolBytes)
			return nil, 0, err
		}
		return prepared, maxArchiveSpoolBytes, nil
	})
}

// prepareOwnedSpool hands build this manager's spool directory, where the
// prepared file is written.
func (m *TransferManager) prepareOwnedSpool(id string, build func(directory string) (*PreparedDownload, int64, error)) (*PreparedDownload, error) {
	if m.isClosed() {
		return nil, ErrUnavailable
	}
	directory, err := m.spool.currentDirectory()
	if err != nil {
		return nil, spoolUnavailable(err)
	}
	m.sweepPreparedDownloads()
	unlock := m.lock("", "\x00download-prepare:"+id)
	defer unlock()
	m.mutex.Lock()
	if existing, exists := m.downloads[id]; exists {
		clone, err := clonePreparedDownload(existing.download)
		m.mutex.Unlock()
		return clone, err
	}
	m.mutex.Unlock()
	prepared, reserved, err := build(directory)
	if err != nil {
		return nil, spoolWriteError(err)
	}
	if !m.canInstallPrepared(id) {
		_ = prepared.Close()
		m.spool.release(reserved)
		return nil, ErrTransferState
	}
	m.mutex.Lock()
	if m.closed {
		m.mutex.Unlock()
		_ = prepared.Close()
		m.spool.release(reserved)
		return nil, ErrUnavailable
	}
	lease := &preparedSpoolLease{spool: m.spool, path: prepared.name, reserved: reserved, refs: 1}
	prepared.remove, prepared.lease = false, lease
	m.downloads[id] = preparedDownloadCache{download: prepared, created: time.Now()}
	clone, cloneErr := clonePreparedDownload(prepared)
	m.mutex.Unlock()
	return clone, cloneErr
}

func clonePreparedDownload(source *PreparedDownload) (*PreparedDownload, error) {
	file, err := os.Open(source.name)
	if err != nil {
		return nil, err
	}
	if source.lease == nil {
		_ = file.Close()
		return nil, ErrTransferState
	}
	source.lease.acquire()
	return &PreparedDownload{file: file, name: source.name, lease: source.lease, limiter: source.limiter, Size: source.Size, Revision: source.Revision}, nil
}

func (m *TransferManager) canInstallPrepared(id string) bool {
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	record := m.jobs[id]
	return record != nil && record.job.Direction == TransferDownload && record.job.Status == TransferRunning
}

func (m *TransferManager) releasePreparedDownload(id string) {
	m.mutex.Lock()
	cached, ok := m.downloads[id]
	if ok {
		delete(m.downloads, id)
	}
	m.mutex.Unlock()
	if ok {
		_ = cached.download.Close()
	}
}

// preparedDownloadCacheTTL is how long a prepared download stays cached for
// its job. The entry normally goes when the job completes, is cancelled or is
// removed. The limit frees one whose page went away and left the job behind,
// so that it stops holding spool space, while a retry after a network drop
// within the hour still reuses the file.
const preparedDownloadCacheTTL = time.Hour

func (m *TransferManager) sweepPreparedDownloads() {
	now := time.Now()
	var expired []*PreparedDownload
	m.mutex.Lock()
	for id, cached := range m.downloads {
		if now.Sub(cached.created) <= preparedDownloadCacheTTL {
			continue
		}
		delete(m.downloads, id)
		expired = append(expired, cached.download)
	}
	m.mutex.Unlock()
	for _, download := range expired {
		_ = download.Close()
	}
}

// StartDownloadDataPlane validates ownership and marks the operation active in
// one jobsMutex critical section. Cancel cannot slip between authorization and
// the stale-sweep protection token.
func (m *TransferManager) StartDownloadDataPlane(id, alias, remotePath string, kind TransferKind) (TransferJob, func(), error) {
	cleaned, err := cleanPublicPath(remotePath, false)
	if err != nil || !transferIDPattern.MatchString(id) {
		return TransferJob{}, nil, ErrInvalidTransfer
	}
	m.jobsMutex.Lock()
	m.initializeJobsLocked()
	record := m.jobs[id]
	if record == nil {
		m.jobsMutex.Unlock()
		return TransferJob{}, nil, ErrTransferNotFound
	}
	job := cloneTransferJob(record.job)
	if job.Direction != TransferDownload || job.Kind != kind || job.Alias != alias || job.RemotePath != cleaned {
		m.jobsMutex.Unlock()
		return TransferJob{}, nil, ErrConflict
	}
	if job.Status != TransferRunning {
		m.jobsMutex.Unlock()
		return TransferJob{}, nil, ErrTransferState
	}
	m.dataPlane[id]++
	m.jobsMutex.Unlock()
	done := func() {
		m.jobsMutex.Lock()
		if m.dataPlane[id] <= 1 {
			delete(m.dataPlane, id)
		} else {
			m.dataPlane[id]--
		}
		m.jobsMutex.Unlock()
	}
	return job, done, nil
}

// BeginDownload pins one response to an opaque content revision. A resumed
// response may start only at the browser's last durable checkpoint; bytes that
// were merely written to a socket are tracked separately in sentBytes.
func (m *TransferManager) BeginDownload(id string, total int64, revision string, offset int64) (TransferJob, error) {
	return m.beginDownload(downloadBeginning{id: id, total: total, revision: revision, offset: offset})
}

// downloadBeginning は、download の答え1つを始める条件。relayed は、spool へ書かずに中継する答えか。
type downloadBeginning struct {
	id       string
	total    int64
	revision string
	offset   int64
	relayed  bool
}

func (m *TransferManager) beginDownload(beginning downloadBeginning) (TransferJob, error) {
	id, total, revision, offset := beginning.id, beginning.total, beginning.revision, beginning.offset
	if !transferIDPattern.MatchString(id) || revision == "" || total < -1 || offset < 0 {
		return TransferJob{}, ErrInvalidTransfer
	}
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	m.initializeJobsLocked()
	record := m.jobs[id]
	if record == nil {
		return TransferJob{}, ErrTransferNotFound
	}
	job := &record.job
	if job.Direction != TransferDownload || job.Status != TransferRunning {
		return TransferJob{}, ErrTransferState
	}
	err := m.rewriteJobLocked(record, true, func(now time.Time) error {
		changed := record.revision != revision || (total >= 0 && job.TotalBytes != total)
		if changed {
			record.revision, record.sentBytes = revision, 0
			job.DownloadRevision = revision
			job.TransferredBytes = 0
			job.TotalBytes = total
			job.BytesPerSecond, job.RemainingSeconds = 0, -1
			record.sampleAt, record.sampleBytes = now, 0
		}
		job.DownloadRevision = record.revision
		if offset != job.TransferredBytes || offset > record.sentBytes {
			// A refused request leaves the ledger as it found it, like the other
			// download entry points. Otherwise the reset above would persist with the
			// next write and discard a checkpoint the browser still holds.
			return ErrOffsetMismatch
		}
		// spool からの答えは、送る前に内容を確かめ終えている。中継の答えは、送り終えてから確かめる。
		record.relayUnverified = beginning.relayed
		return nil
	})
	if err != nil {
		return TransferJob{}, err
	}
	return cloneTransferJob(*job), nil
}

// RecordDownloadSent records a server-observed socket high-water mark. It does
// not advance TransferredBytes: only a durable browser checkpoint ACK may do
// that, so a crash can safely request retransmission of an already-sent suffix.
func (m *TransferManager) RecordDownloadSent(id string, sent, total int64, revision string) (TransferJob, error) {
	if !transferIDPattern.MatchString(id) || revision == "" || sent < 0 || total < -1 {
		return TransferJob{}, ErrInvalidTransfer
	}
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	m.initializeJobsLocked()
	record := m.jobs[id]
	if record == nil {
		return TransferJob{}, ErrTransferNotFound
	}
	job := &record.job
	if job.Direction != TransferDownload || job.Status != TransferRunning || record.revision != revision {
		return TransferJob{}, ErrTransferState
	}
	if total >= 0 && sent > total {
		return TransferJob{}, ErrOffsetMismatch
	}
	err := m.rewriteJobLocked(record, false, func(time.Time) error {
		if total >= 0 {
			job.TotalBytes = total
		}
		record.sentBytes = max(record.sentBytes, sent)
		return nil
	})
	if err != nil {
		return TransferJob{}, err
	}
	return cloneTransferJob(*job), nil
}

// VerifyDownloadComplete confirms that an earlier response from this engine
// actually sent the whole pinned revision. A metadata-only verify request must
// never manufacture sentBytes after an engine restart.
func (m *TransferManager) VerifyDownloadComplete(id string, total int64, revision string) (TransferJob, error) {
	if !transferIDPattern.MatchString(id) || revision == "" || total < 0 {
		return TransferJob{}, ErrInvalidTransfer
	}
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	m.initializeJobsLocked()
	record := m.jobs[id]
	if record == nil {
		return TransferJob{}, ErrTransferNotFound
	}
	job := &record.job
	if job.Direction != TransferDownload || job.Status != TransferRunning || record.revision != revision {
		return TransferJob{}, ErrTransferState
	}
	if job.TotalBytes != total || record.sentBytes != total {
		return TransferJob{}, ErrOffsetMismatch
	}
	if err := m.rewriteJobLocked(record, true, func(time.Time) error { return nil }); err != nil {
		return TransferJob{}, err
	}
	return cloneTransferJob(*job), nil
}

// AcknowledgeDownload advances (or reconciles backwards) to an OPFS-durable
// offset only when it belongs to the currently pinned response revision and is
// no larger than bytes the server actually sent.
func (m *TransferManager) AcknowledgeDownload(id string, offset int64, revision string) (TransferJob, error) {
	if !transferIDPattern.MatchString(id) || revision == "" || offset < 0 {
		return TransferJob{}, ErrInvalidTransfer
	}
	m.jobsMutex.Lock()
	defer m.jobsMutex.Unlock()
	m.initializeJobsLocked()
	record := m.jobs[id]
	if record == nil {
		return TransferJob{}, ErrTransferNotFound
	}
	job := &record.job
	if job.Direction != TransferDownload || job.Status != TransferRunning || record.revision != revision {
		return TransferJob{}, ErrTransferState
	}
	if offset > record.sentBytes || (job.TotalBytes >= 0 && offset > job.TotalBytes) {
		return TransferJob{}, ErrOffsetMismatch
	}
	// 中継の答えは、全部のバイトを送ったあとでファイルが変わったと分かることがある。そのとき
	// 受け取った側には本文が最後まで届いているので、最後までの報告をここで断る。
	if record.relayUnverified && offset >= job.TotalBytes {
		return TransferJob{}, ErrConflict
	}
	err := m.rewriteJobLocked(record, false, func(now time.Time) error {
		if offset < job.TransferredBytes {
			job.BytesPerSecond, job.RemainingSeconds = 0, -1
			record.sampleAt, record.sampleBytes = now, offset
		}
		job.TransferredBytes = offset
		m.updateRateLocked(record, now)
		return nil
	})
	if err != nil {
		return TransferJob{}, err
	}
	return cloneTransferJob(*job), nil
}
