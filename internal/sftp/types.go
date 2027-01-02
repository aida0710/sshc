// Package sftp は、SSH 接続上のリモートファイル操作を提供する。
package sftp

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"time"
)

const MaxEditableFileBytes = 2 << 20

// MaxPreviewFileBytes は、一覧の詳細モーダルが画像を表示するために engine が
// 丸ごと読んでよい上限である。編集用より大きいのは写真が 2 MiB を超えるのが
// 普通だからで、これを超えるものは preview ではなく download に回す。
//
// data: URL は base64 なので、browser 側では約 4/3 倍の文字列になる。
const MaxPreviewFileBytes = 8 << 20

var (
	ErrUnsupportedOperation = errors.New("SFTP server does not support this operation")
	ErrMetadataUnavailable  = errors.New("SFTP server did not provide the entry type")
	ErrOwnershipUnavailable = errors.New("SFTP server did not provide UID/GID")
	ErrInvalidSpace         = errors.New("SFTP server returned invalid filesystem capacity")
	ErrNotSymlink           = errors.New("remote path is not a symbolic link")
	ErrUnavailable          = errors.New("sftp service is unavailable")
	ErrInvalidAlias         = errors.New("ssh alias is required")
	ErrInvalidPath          = errors.New("remote path must be an absolute POSIX path")
	ErrRootOperation        = errors.New("operation on the remote root is not allowed")
	ErrNotRegularFile       = errors.New("remote path is not a regular file")
	ErrNotDirectory         = errors.New("remote path is not a directory")
	ErrTextTooLarge         = errors.New("remote file is too large to edit")
	ErrNotUTF8              = errors.New("remote file is not UTF-8 text")
	ErrConflict             = errors.New("remote file changed since it was read")
	ErrAlreadyExists        = errors.New("remote path already exists")
	// ErrNameCollision is a target entry that the same transfer already wrote
	// under a name differing only by case or Unicode normalization.
	ErrNameCollision    = errors.New("target resolves two source names to one entry")
	ErrRevisionRequired = errors.New("content revision is required")
	ErrTransferTooLarge = errors.New("transferred file exceeds the requested size limit")
	ErrInvalidTransfer  = errors.New("invalid transfer identifier")
	ErrOffsetMismatch   = errors.New("upload offset does not match the remote part file")
	ErrUploadIncomplete = errors.New("upload part file is incomplete")
	ErrTransferNotFound = errors.New("transfer job was not found")
	ErrTransferState    = errors.New("transfer job state transition is invalid")
	ErrTransferLimit    = errors.New("transfer concurrency limit reached")
	ErrSpoolUnavailable = errors.New("download spool is unavailable")
	ErrSpoolFull        = errors.New("download spool does not have enough free space")
	ErrPreviewTooLarge  = errors.New("remote file is too large to preview")
	ErrPreviewType      = errors.New("remote file has no previewable type")
	// ErrNoOpenConnection is a borrow from a host that has no connection open.
	ErrNoOpenConnection = errors.New("no SFTP connection is open to this host")
	ErrInvalidQuery     = errors.New("search needs something to look for")
	ErrUnsupportedEntry = errors.New("remote entry type cannot be copied")
	ErrCompareLimit     = errors.New("directory comparison exceeded its safety limit")
	ErrTraversalLimit   = errors.New("directory traversal exceeded its safety limit")
	// ErrPathThroughLink は、途中のフォルダがシンボリックリンクになっているパスの変更を断る。リンク先は確認と実行の間に
	// 変えられるので、確認した項目とは別の項目を変えうる。
	ErrPathThroughLink = errors.New("remote path goes through a symbolic link")
	// ErrTargetInsideSource is a folder copy or move whose target is the
	// source folder itself or lies inside it.
	ErrTargetInsideSource = errors.New("target is the source folder or inside it")
	// ErrTargetIsSource is a file copy or move whose target is the source
	// file itself, also when it is reached through another alias of the same
	// server or through a symbolic link on the target's path.
	ErrTargetIsSource = errors.New("target is the source file itself")
)

type EntryType string

const (
	EntryFile      EntryType = "file"
	EntryDirectory EntryType = "directory"
	EntrySymlink   EntryType = "symlink"
	EntryOther     EntryType = "other"
)

// Ownership is available only when the metadata source explicitly supplied both IDs.
type Ownership struct {
	UID uint32
	GID uint32
}

// Entry は、file browser が表示するひとつのリモート項目である。
// Revision は metadata revision であり、upload の競合検査に使える。
type Entry struct {
	Name       string
	Path       string
	Type       EntryType
	Size       int64
	Mode       fs.FileMode
	ModifiedAt time.Time
	Revision   string
	Ownership  *Ownership
	// For a symlink only: the target as the server reports it, and the type
	// of the entry the chain ends at. TargetType stays empty when the target
	// cannot be read. Size and ModifiedAt are the target's when it is a file;
	// Revision stays the link's own, as the mutations that check it do.
	LinkTarget string
	TargetType LinkTargetType
}

// opensAsDirectory says whether the entry lists as a folder: a directory,
// or a symlink that ends at one. Listings put those first.
func (entry Entry) opensAsDirectory() bool {
	return entry.Type == EntryDirectory || entry.TargetType == LinkTargetDirectory
}

// LinkTargetType is what a symlink chain ends at. It is never another link,
// because the chain is followed to its end.
type LinkTargetType string

const (
	LinkTargetFile      LinkTargetType = "file"
	LinkTargetDirectory LinkTargetType = "directory"
	LinkTargetOther     LinkTargetType = "other"
)

// Listing は、SFTP serverが正規化した絶対パスと、その直下の項目をまとめる。
// Pathは初期表示でserverの作業ディレクトリを解決した場合にも絶対パスになる。
type Listing struct {
	Path    string
	Entries []Entry
}

// TextFile は、editor に渡せる UTF-8 ファイルである。
// Revision は内容を含む revision であり、SaveText へそのまま返す。
type TextFile struct {
	Entry    Entry
	Contents string
	Revision string
}

// SearchResult は、あるディレクトリ配下の名前または内容の一致である。
//
// Truncated は、上限や読み取れない項目のために検索が部分的だったことを示す。
// 「これで全部だ」と言えないことを、画面がそのまま言えるようにする。
type SearchResult struct {
	Path      string
	Query     string
	Entries   []Entry
	Truncated bool
	Mode      SearchMode
	Matches   []ContentMatch
	Omissions []SearchOmission
	BytesRead int64
}

// DirectoryStats is a bounded summary of a remote directory tree. Truncated
// is true when an unreadable branch or the traversal budget prevented a full
// count, so callers never mistake a partial byte count for an exact one.
type DirectoryStats struct {
	Path        string
	Bytes       int64
	Files       int
	Directories int
	Truncated   bool
}

type DirectoryDifferenceStatus string

const (
	DirectorySame         DirectoryDifferenceStatus = "same"
	DirectoryDifferent    DirectoryDifferenceStatus = "different"
	DirectoryLeftOnly     DirectoryDifferenceStatus = "left_only"
	DirectoryRightOnly    DirectoryDifferenceStatus = "right_only"
	DirectoryTypeMismatch DirectoryDifferenceStatus = "type_mismatch"
	DirectoryUnverified   DirectoryDifferenceStatus = "unverified"
)

// DirectoryDifference describes one relative path below two comparison roots.
// Entries are pointers because one side may not exist.
type DirectoryDifference struct {
	RelativePath string
	Status       DirectoryDifferenceStatus
	Left         *Entry
	Right        *Entry
	Omission     string
}

type DirectoryComparison struct {
	LeftPath  string
	RightPath string
	Entries   []DirectoryDifference
	Mode      ComparisonMode
	BytesRead int64
	Truncated bool
}

type RemoteTransferOperation string

const (
	RemoteCopy   RemoteTransferOperation = "copy"
	RemoteMove   RemoteTransferOperation = "move"
	RemoteDelete RemoteTransferOperation = "delete"
	RemoteGet    RemoteTransferOperation = "get"
	RemotePut    RemoteTransferOperation = "put"
)

type RemoteTransferRequest struct {
	SourceAlias     string
	SourcePath      string
	TargetAlias     string
	TargetPath      string
	Operation       RemoteTransferOperation
	Overwrite       bool
	ExcludePatterns []string
}

type RemoteTransferPlan struct {
	Kind       TransferKind
	Name       string
	TotalBytes int64
}

// Preview は、詳細モーダルがそのまま描ける bytes である。ContentType は
// 中身から決まった許可済みの型だけを取り、名前も SFTP server の申告も見ない。
type Preview struct {
	Entry       Entry
	ContentType string
	Contents    []byte
	Revision    string
}

type Transfer struct {
	Path     string
	Bytes    int64
	Revision string
}

type ResumableUpload struct {
	ID               string
	Path             string
	Offset           int64
	Size             int64
	ExpectedRevision string
	CompletedRanges  []UploadRange
	Parallelism      int
	ChunkBytes       int64
}

// UploadRange is one complete, durable range in a parallel upload part.
// Ranges are sorted, non-overlapping and coalesced before they are persisted.
type UploadRange struct {
	Offset int64 `json:"offset"`
	Size   int64 `json:"size"`
}

// UploadTarget names the running upload job and the remote file it writes.
type UploadTarget struct {
	Alias      string
	ID         string
	RemotePath string
}

// UploadRangeWrite is one configured range of a split upload. Range.Size is
// the number of bytes Contents must deliver, and Total is the size of the
// whole file, which every range of the job must agree on.
type UploadRangeWrite struct {
	Target   UploadTarget
	Range    UploadRange
	Total    int64
	Contents io.Reader
}

// UploadAppend is the next chunk of a sequential upload: Contents goes at
// Offset of the part, and Total is the size of the whole file.
type UploadAppend struct {
	Target   UploadTarget
	Offset   int64
	Total    int64
	Contents []byte
}

// UploadCompletion asks to publish the part of an upload once it holds all
// Total bytes of the source SourceFingerprint names. ExpectedRevision is the
// target revision the upload started against.
type UploadCompletion struct {
	Target            UploadTarget
	Total             int64
	ExpectedRevision  string
	SourceFingerprint string
}

type StartUploadOptions struct {
	Size              int64
	Overwrite         bool
	ExpectedRevision  string
	SourceFingerprint string
}

type WriteSeekCloser interface {
	io.Writer
	io.Seeker
	Truncate(size int64) error
	io.Closer
}

// Remote は SFTP client のうち service が使う操作だけを表す。
//
// 1つの Remote は1つの操作が占有し、別の操作へ同時に貸し出されることはない。ただし
// RemotePool（remotepool.go）が同じ接続を次の操作へ使い回すので、接続は操作をまたいで
// 生き続ける。1つの操作の中でも describeLinks のように複数の goroutine から同時に呼ぶ
// ことがあるので、実装は並行呼び出しに安全でなければならない（pkg/sftp の Client は
// 安全）。実装の Close は接続を本当に閉じる。プールへ返すか捨てるかは、操作に渡す前に
// 包む pooledRemote と contextRemote の Close が決める。
type Remote interface {
	io.Closer
	Getwd(ctx context.Context) (string, error)
	// RealPath asks the server for the absolute form of path (SSH_FXP_REALPATH).
	// OpenSSH's sftp-server follows the symbolic links on the way; a server
	// that only cleans the path, as pkg/sftp's does, does not follow them.
	RealPath(path string) (string, error)
	ReadDir(ctx context.Context, path string) ([]fs.FileInfo, error)
	Lstat(path string) (fs.FileInfo, error)
	ReadLink(path string) (string, error)
	Open(path string) (io.ReadCloser, error)
	Create(path string) (io.WriteCloser, error)
	OpenFile(path string, flags int) (WriteSeekCloser, error)
	Mkdir(path string) error
	Chmod(path string, mode fs.FileMode) error
	// Chtimes sets the modification time, as a transfer keeps the source's.
	Chtimes(path string, modified time.Time) error
	Replace(oldPath, newPath string) error
	Rename(oldPath, newPath string) error
	Remove(path string) error
	RemoveDirectory(path string) error
}

// RangeRemote は、ひとつのremote fileを指定offsetから読める実装である。
// 大きなdownloadは複数の独立したSFTP connectionから別々の範囲を読む。
// 対応しないRemoteは従来どおり1本のstreamへ戻す。
type RangeRemote interface {
	OpenRange(path string, offset int64) (io.ReadCloser, error)
}

type OpenRemote func(ctx context.Context, alias string) (Remote, error)
