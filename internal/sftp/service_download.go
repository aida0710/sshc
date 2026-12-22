package sftp

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"sync"
)

// Single-file and directory downloads served to the browser: a prepared
// download is a bounded, resumable reader over a remote file or a ZIP
// spooled to a temporary file, copied out in one stream or in ranges.

type archiveBudget struct {
	entries int
	bytes   int64
}

// PreparedDownload is an immutable local spool of one remote-file read. Its
// revision hashes the exact bytes that will be sent, rather than SFTP v3's
// second-resolution metadata. This prevents equal-size, same-mtime remote
// replacements from being joined to an older downloaded prefix.
type PreparedDownload struct {
	file     *os.File
	name     string
	remove   bool
	lease    *preparedSpoolLease
	Size     int64
	Revision string
	limiter  *transferLimiter
}

func (download *PreparedDownload) Close() error {
	if download == nil || download.file == nil {
		return nil
	}
	err := download.file.Close()
	var removeErr error
	if download.remove {
		removeErr = os.Remove(download.name)
	} else if download.lease != nil {
		download.lease.release()
	}
	download.file = nil
	return errors.Join(err, removeErr)
}

type boundedArchiveWriter struct {
	destination io.Writer
	remaining   int64
}

func (writer *boundedArchiveWriter) Write(contents []byte) (int, error) {
	if int64(len(contents)) > writer.remaining {
		return 0, ErrTransferTooLarge
	}
	written, err := writer.destination.Write(contents)
	writer.remaining -= int64(written)
	return written, err
}

func (s Service) prepareArchive(ctx context.Context, alias, remotePath, temporaryDirectory string, maxBytes int64) (_ *PreparedDownload, resultErr error) {
	if maxBytes <= 0 {
		return nil, ErrInvalidTransfer
	}
	temporary, err := os.CreateTemp(temporaryDirectory, "archive-*.part")
	if err != nil {
		return nil, err
	}
	prepared := &PreparedDownload{file: temporary, name: temporary.Name(), remove: true, limiter: s.transferLimiter}
	defer func() {
		if resultErr != nil {
			_ = prepared.Close()
		}
	}()
	hash := sha256.New()
	destination := &boundedArchiveWriter{destination: io.MultiWriter(temporary, hash), remaining: maxBytes}
	if _, err := s.DownloadArchive(ctx, alias, remotePath, destination); err != nil {
		return nil, err
	}
	if err := temporary.Sync(); err != nil {
		return nil, err
	}
	info, err := temporary.Stat()
	if err != nil {
		return nil, err
	}
	prepared.Size = info.Size()
	prepared.Revision = ContentRevisionOf(hash)
	return prepared, nil
}

func (download *PreparedDownload) WriteFrom(ctx context.Context, offset int64, destination io.Writer) (int64, error) {
	if download == nil || download.file == nil || offset < 0 || offset > download.Size {
		return 0, ErrOffsetMismatch
	}
	if _, err := download.file.Seek(offset, io.SeekStart); err != nil {
		return 0, err
	}
	return copyContext(ctx, download.transferWriter(ctx, destination), io.LimitReader(download.file, download.Size-offset), 0)
}

// DownloadRequest は、リモートのファイルを spool へ取り込む条件。
type DownloadRequest struct {
	Alias      string
	RemotePath string
	// TemporaryDirectory が空なら OS の一時領域に spool する。
	TemporaryDirectory string
	// Reserve は spool を作る前に既知のサイズ分の容量を確保する。nil なら確保しない。
	Reserve func(size int64) error
	// この閾値以上のファイルは、対応するホストなら並列に range で取る。
	// SplitThreshold か SplitChunkBytes が 0、SplitParallelism が 1 以下なら順次。
	SplitThreshold   int64
	SplitParallelism int
	SplitChunkBytes  int64
	// Progress は並列取得の各 range の進み具合を受け取る。nil なら報告しない。
	Progress func(DownloadPartProgress)
}

// downloadRanges は、並列取得の 1 ファイル分の作業。
type downloadRanges struct {
	alias       string
	remotePath  string
	destination *os.File
	size        int64
	parallelism int
	chunkBytes  int64
	progress    func(DownloadPartProgress)
}

func (s Service) prepareDownload(ctx context.Context, request DownloadRequest) (_ *PreparedDownload, resultErr error) {
	alias, temporaryDirectory, reserve, progress := request.Alias, request.TemporaryDirectory, request.Reserve, request.Progress
	splitThreshold, splitParallelism, splitChunkBytes := request.SplitThreshold, request.SplitParallelism, request.SplitChunkBytes
	cleaned, err := cleanPublicPath(request.RemotePath, false)
	if err != nil {
		return nil, err
	}
	remote, err := s.openRequest(ctx, alias)
	if err != nil {
		return nil, err
	}
	defer func() { closeTransferRemote(remote, resultErr) }()
	// A symlink downloads the file it points to, under the link's own name.
	file, err := locateFile(remote, cleaned)
	if err != nil {
		return nil, err
	}
	cleaned = file.stored
	before, err := remote.Lstat(cleaned)
	if err != nil {
		return nil, err
	}
	if !before.Mode().IsRegular() {
		return nil, ErrNotRegularFile
	}
	if before.Size() < 0 || before.Size() > maxRegularFileTransferBytes {
		return nil, ErrTransferTooLarge
	}
	// Reserve the complete known size before opening or creating a spool. This
	// makes the spool quota that every sshc process of the user shares a hard
	// bound even with concurrent jobs.
	if reserve != nil {
		if err := reserve(before.Size()); err != nil {
			return nil, err
		}
	}
	temporary, err := os.CreateTemp(temporaryDirectory, "download-*.part")
	if err != nil {
		return nil, err
	}
	prepared := &PreparedDownload{file: temporary, name: temporary.Name(), remove: true, limiter: s.transferLimiter}
	defer func() {
		if resultErr != nil {
			_ = prepared.Close()
		}
	}()
	written := int64(0)
	splitParallelism = s.boundedParallelism(alias, splitParallelism)
	if before.Size() >= splitThreshold && splitThreshold > 0 && splitParallelism > 1 && splitChunkBytes > 0 {
		if _, supported := remote.(RangeRemote); supported {
			written, err = s.copyDownloadRanges(ctx, remote, downloadRanges{
				alias: alias, remotePath: cleaned, destination: temporary, size: before.Size(),
				parallelism: splitParallelism, chunkBytes: splitChunkBytes, progress: progress,
			})
			// A host that would not take the extra connections still serves
			// the file over the one that is open.
			if errors.Is(err, errRangeConnections) {
				written, err = 0, nil
				if _, seekErr := temporary.Seek(0, io.SeekStart); seekErr != nil {
					return nil, seekErr
				}
			}
		}
	}
	if written == 0 && before.Size() > 0 && err == nil {
		written, err = s.copyDownloadSequential(ctx, remote, cleaned, temporary, before.Size(), progress)
	}
	if err != nil {
		return nil, err
	}
	after, err := remote.Lstat(cleaned)
	if err != nil {
		return nil, err
	}
	if written != before.Size() || metadataRevision(before) != metadataRevision(after) {
		return nil, ErrConflict
	}
	// 渡し終えたら消すファイルなので fsync しない。fsync はファイル全体が保存先の
	// ディスクへ書かれるまで待つので、書き込みの遅いディスクでは受け取るより長くかかる。
	if _, err := temporary.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	hash := sha256.New()
	if hashed, err := copyContext(ctx, hash, temporary, 0); err != nil {
		return nil, err
	} else if hashed != written {
		return nil, ErrConflict
	}
	prepared.Size = written
	prepared.Revision = ContentRevisionOf(hash)
	return prepared, nil
}

func (s Service) copyDownloadSequential(
	ctx context.Context, remote Remote, remotePath string, destination *os.File, size int64,
	progress func(DownloadPartProgress),
) (int64, error) {
	source, err := remote.Open(remotePath)
	if err != nil {
		return 0, err
	}
	defer source.Close()
	if progress != nil {
		progress(DownloadPartProgress{Index: 0, TotalBytes: size})
	}
	output := s.transferWriter(ctx, destination)
	if progress != nil {
		output = &downloadProgressWriter{destination: output, progress: func(written int64) {
			progress(DownloadPartProgress{Index: 0, TransferredBytes: written, TotalBytes: size})
		}}
	}
	var written int64
	if fastSource, ok := source.(io.WriterTo); ok {
		// File.WriteTo keeps pkg/sftp's read pipeline full across the whole
		// file, where copyContext lets it drain after every chunk. Wrapping the
		// source would hide WriteTo, so the writer carries the bound instead.
		written, err = fastSource.WriteTo(&boundedContextWriter{ctx: ctx, destination: output, remaining: size})
	} else {
		written, err = copyContext(ctx, output, io.LimitReader(source, size), 0)
	}
	if err != nil {
		return 0, err
	}
	var extra [1]byte
	extraBytes, extraErr := source.Read(extra[:])
	if extraBytes != 0 {
		return 0, ErrConflict
	}
	if extraErr != nil && !errors.Is(extraErr, io.EOF) {
		return 0, extraErr
	}
	return written, nil
}

type boundedContextWriter struct {
	ctx         context.Context
	destination io.Writer
	remaining   int64
}

func (w *boundedContextWriter) Write(contents []byte) (int, error) {
	if err := w.ctx.Err(); err != nil {
		return 0, err
	}
	if int64(len(contents)) > w.remaining {
		return 0, ErrConflict
	}
	n, err := w.destination.Write(contents)
	w.remaining -= int64(n)
	return n, err
}

type downloadRange struct {
	offset int64
	size   int64
}

// errRangeConnections says the extra connections a ranged download needs
// could not all be opened; nothing has been read yet.
var errRangeConnections = errors.New("could not open the connections for a ranged download")

// copyDownloadRanges reads non-overlapping ranges over independent SFTP
// connections. The local spool still becomes the single immutable, hashed
// representation used by HTTP retries and browser checkpoints. The extra
// connections are opened before any range is read, so a host that refuses
// them costs nothing but the attempt.
func (s Service) copyDownloadRanges(ctx context.Context, firstRemote Remote, work downloadRanges) (_ int64, operationErr error) {
	alias, remotePath, destination, progress := work.alias, work.remotePath, work.destination, work.progress
	size, parallelism, chunkBytes := work.size, work.parallelism, work.chunkBytes
	if size <= 0 || parallelism <= 1 || chunkBytes <= 0 {
		return 0, ErrInvalidTransfer
	}
	ranges := make([]downloadRange, 0, int((size+chunkBytes-1)/chunkBytes))
	for offset := int64(0); offset < size; offset += chunkBytes {
		ranges = append(ranges, downloadRange{offset: offset, size: min(chunkBytes, size-offset)})
	}
	workerContext, cancel := context.WithCancel(ctx)
	defer cancel()
	workerCount := min(parallelism, len(ranges))
	remotes := []Remote{firstRemote}
	for len(remotes) < workerCount {
		extra, err := s.openRequest(workerContext, alias)
		if err != nil {
			for _, opened := range remotes[1:] {
				_ = opened.Close()
			}
			return 0, fmt.Errorf("%w: %w", errRangeConnections, err)
		}
		remotes = append(remotes, extra)
	}
	defer func() {
		for _, opened := range remotes[1:] {
			closeTransferRemote(opened, operationErr)
		}
	}()
	if err := destination.Truncate(size); err != nil {
		return 0, err
	}
	assignments := make([][]downloadRange, workerCount)
	for index, portion := range ranges {
		worker := index % workerCount
		assignments[worker] = append(assignments[worker], portion)
	}
	writtenParts := make(chan int64, len(ranges))
	var workers sync.WaitGroup
	var firstErr error
	var errorOnce sync.Once
	fail := func(err error) {
		errorOnce.Do(func() {
			firstErr = err
			cancel()
		})
	}
	for workerIndex := range workerCount {
		var workerTotal int64
		for _, portion := range assignments[workerIndex] {
			workerTotal += portion.size
		}
		if progress != nil {
			progress(DownloadPartProgress{Index: workerIndex, TotalBytes: workerTotal})
		}
		workers.Add(1)
		go func(workerIndex int, workerTotal int64) {
			defer workers.Done()
			remote := remotes[workerIndex]
			ranged, ok := remote.(RangeRemote)
			if !ok {
				fail(ErrInvalidTransfer)
				return
			}
			var workerWritten int64
			for _, portion := range assignments[workerIndex] {
				last := portion.offset+portion.size == size
				written, err := s.copyDownloadRange(workerContext, ranged, remotePath, destination, portion, last, func(chunkWritten int64) {
					if progress != nil {
						progress(DownloadPartProgress{Index: workerIndex, TransferredBytes: workerWritten + chunkWritten, TotalBytes: workerTotal})
					}
				})
				if err != nil {
					fail(err)
					return
				}
				workerWritten += written
				writtenParts <- written
			}
		}(workerIndex, workerTotal)
	}
	workers.Wait()
	close(writtenParts)
	if firstErr != nil {
		return 0, firstErr
	}
	var written int64
	for part := range writtenParts {
		written += part
	}
	return written, nil
}

func (s Service) copyDownloadRange(
	ctx context.Context, remote RangeRemote, remotePath string, destination *os.File, portion downloadRange, last bool,
	progress func(int64),
) (int64, error) {
	source, err := remote.OpenRange(remotePath, portion.offset)
	if err != nil {
		return 0, err
	}
	defer source.Close()
	output := s.transferWriter(ctx, io.NewOffsetWriter(destination, portion.offset))
	if progress != nil {
		output = &downloadProgressWriter{destination: output, progress: progress}
	}
	written, err := copyContext(ctx, output, io.LimitReader(source, portion.size), 0)
	if err != nil {
		return written, err
	}
	if written != portion.size {
		return written, ErrConflict
	}
	if last {
		var extra [1]byte
		if count, readErr := source.Read(extra[:]); count != 0 || (readErr != nil && !errors.Is(readErr, io.EOF)) {
			return written, ErrConflict
		}
	}
	return written, nil
}

type downloadProgressWriter struct {
	destination io.Writer
	written     int64
	progress    func(int64)
}

func (writer *downloadProgressWriter) Write(contents []byte) (int, error) {
	written, err := writer.destination.Write(contents)
	writer.written += int64(written)
	writer.progress(writer.written)
	return written, err
}
