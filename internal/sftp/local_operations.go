package sftp

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"strings"

	"sshc/internal/platform"
)

// Local paths name the engine filesystem, never the browser filesystem. The
// entries share Entry with remote listings so that one file list can show
// either side with the same columns.
type LocalListing struct {
	Path    string  `json:"path"`
	Home    string  `json:"home"`
	Entries []Entry `json:"entries"`
}

// cleanLocalPath is the local counterpart of cleanPublicPath: it checks that
// value is an absolute path on the engine's file system and returns it cleaned,
// with `/` as the separator. An empty value and a leading `~` stand for the
// engine user's home. A path that cleaning would change beyond a trailing
// separator is refused rather than silently rewritten.
func cleanLocalPath(value string) (string, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	if value == "" {
		value = home
	} else if belowHome, ok := platform.CutTypedHome(value); ok {
		value = filepath.Join(home, filepath.FromSlash(belowHome))
	}
	if strings.ContainsRune(value, 0) || !filepath.IsAbs(value) {
		return "", ErrInvalidPath
	}
	cleaned := filepath.Clean(value)
	withoutTrailingSlash := strings.TrimSuffix(strings.TrimSuffix(value, "/"), string(filepath.Separator))
	if cleaned != value && value != filepath.ToSlash(cleaned) &&
		withoutTrailingSlash != cleaned && withoutTrailingSlash != filepath.ToSlash(cleaned) {
		return "", ErrInvalidPath
	}
	return filepath.ToSlash(cleaned), nil
}

// openLocalRoot は、value の親のフォルダを os.Root で開き、その中の value の名前を返す。value がドライブの根なら、
// 根を開いて "." を返す。
//
// 開くのを親のフォルダにするのは、転送のあいだに、受け取り先の中のフォルダが外を指すリンクに替わっても、os.Root に
// 断らせるためである。os.Root は、開いたフォルダの中から出るリンクをたどらない。ドライブの根を開くと、どこを指す
// リンクも中になる。
//
// value より上のリンクは、絶対のものも含めて先に解決する。ユーザーが選んだ場所までの道なので、たどってよい。value
// 自身は解決しないので、リンクを直接指していれば checkLocal が断る。
func openLocalRoot(value string) (*os.Root, string, error) {
	absolute, err := cleanLocalPath(value)
	if err != nil {
		return nil, "", err
	}
	named := filepath.FromSlash(absolute)
	directory, name := filepath.Dir(named), filepath.Base(named)
	if directory == named {
		name = "."
	}
	parent, err := filepath.EvalSymlinks(directory)
	if err != nil {
		return nil, "", err
	}
	if info, err := os.Stat(parent); err != nil {
		return nil, "", err
	} else if !info.IsDir() {
		return nil, "", ErrNotDirectory
	}
	root, err := os.OpenRoot(parent)
	if err != nil {
		return nil, "", err
	}
	return root, name, nil
}

func checkLocal(root *os.Root, relative string, allowMissing bool) (fs.FileInfo, error) {
	if relative == "." {
		return root.Lstat(".")
	}
	parts := strings.Split(relative, "/")
	for index := range parts {
		current := path.Join(parts[:index+1]...)
		var info fs.FileInfo
		var err error
		if index < len(parts)-1 {
			info, err = root.Stat(current)
		} else {
			info, err = root.Lstat(current)
		}
		if err != nil {
			if allowMissing && index == len(parts)-1 && errors.Is(err, fs.ErrNotExist) {
				return nil, nil
			}
			return nil, err
		}
		if info.Mode()&fs.ModeSymlink != 0 {
			return nil, ErrUnsupportedEntry
		}
		if index < len(parts)-1 && !info.IsDir() {
			return nil, ErrNotDirectory
		}
		if index == len(parts)-1 {
			return info, nil
		}
	}
	return nil, ErrInvalidPath
}

// ListLocal lists a folder of the engine's file system. Opening a folder
// follows every link on the way, as opening a remote one does. A link inside
// it is listed as a symlink with what it points to, so the pane refuses to
// hand it to a transfer, which never follows links.
func ListLocal(value string) (_ LocalListing, err error) {
	defer func() { err = labelLocalAccessRefusal(err) }()
	cleaned, err := cleanLocalPath(value)
	if err != nil {
		return LocalListing{}, err
	}
	directory := filepath.FromSlash(cleaned)
	info, err := os.Stat(directory)
	if err != nil {
		return LocalListing{}, err
	}
	if !info.IsDir() {
		return LocalListing{}, ErrNotDirectory
	}
	children, err := os.ReadDir(directory)
	if err != nil {
		return LocalListing{}, err
	}
	entries := make([]Entry, 0, len(children))
	for _, child := range children {
		// Windows directory listings can cache metadata that differs from Lstat.
		// Use fresh metadata so listed revisions agree with local mutations.
		childInfo, err := os.Lstat(filepath.Join(directory, child.Name()))
		if err != nil {
			// The entry was removed after the folder was read.
			continue
		}
		entry := entryFrom(cleaned, childInfo)
		switch entry.Type {
		case EntrySymlink:
			describeLocalLink(&entry, filepath.Join(directory, child.Name()))
		case EntryFile, EntryDirectory:
		default:
			continue
		}
		entries = append(entries, entry)
	}
	sortListing(entries)
	home, err := os.UserHomeDir()
	if err != nil {
		return LocalListing{}, err
	}
	return LocalListing{Path: cleaned, Home: filepath.ToSlash(home), Entries: entries}, nil
}

// describeLocalLink fills in where a local symlink points and what it ends at,
// as describeLinks does for a remote one. The target may be an absolute path.
func describeLocalLink(entry *Entry, linkPath string) {
	if target, err := os.Readlink(linkPath); err == nil {
		entry.LinkTarget = filepath.ToSlash(target)
	}
	if info, err := os.Stat(linkPath); err == nil {
		entry.describeTarget(info)
	}
}

func (s Service) CopyLocal(ctx context.Context, request RemoteTransferRequest, progress func(int64) error) (err error) {
	defer func() { err = labelLocalAccessRefusal(err) }()
	if !validTransferExclusionPatterns(request.ExcludePatterns) {
		return ErrInvalidTransfer
	}
	if request.Operation != RemoteGet && request.Operation != RemotePut {
		return ErrInvalidTransfer
	}
	var localPath string
	if request.Operation == RemotePut {
		localPath = request.SourcePath
	} else {
		localPath = request.TargetPath
	}
	root, relative, err := openLocalRoot(localPath)
	if err != nil {
		return err
	}
	defer root.Close()
	transfer := &localCopy{
		service: s, root: root, overwrite: request.Overwrite, progress: progress,
		published: newPublishedNames(), exclusions: transferExclusions(request.ExcludePatterns),
	}
	if request.Operation == RemotePut {
		sourceInfo, err := checkLocal(root, relative, false)
		if err != nil {
			return err
		}
		remote, err := s.openRequest(ctx, request.TargetAlias)
		if err != nil {
			return err
		}
		defer remote.Close()
		transfer.alias, transfer.remote, transfer.sourceRoot = request.TargetAlias, remote, relative
		return transfer.put(ctx, relative, request.TargetPath, sourceInfo)
	}
	remote, err := s.openRequest(ctx, request.SourceAlias)
	if err != nil {
		return err
	}
	defer remote.Close()
	sourceInfo, err := remote.Lstat(request.SourcePath)
	if err != nil {
		return err
	}
	transfer.alias, transfer.remote, transfer.sourceRoot = request.SourceAlias, remote, request.SourcePath
	return transfer.get(ctx, request.SourcePath, relative, sourceInfo)
}

// downloadedFolderOwnerAccess is added to the mode of a folder that get
// creates. Without owner write, a remote folder such as a Go module cache
// (dr-xr-xr-x) would refuse its own children, and a rerun or a local delete
// would fail too. get does not carry remote permissions to files either: they
// are created 0600.
const downloadedFolderOwnerAccess fs.FileMode = 0o700

// localCopy runs one transfer between the engine's file system (root) and a
// remote, in either direction.
type localCopy struct {
	service Service
	root    *os.Root
	// alias names the host remote is connected to.
	alias     string
	remote    Remote
	overwrite bool
	progress  func(int64) error
	// published lets an approved overwrite replace only entries that were at
	// the target before this run.
	published *publishedNames

	transferred int64
	sourceRoot  string
	exclusions  transferExclusions
	visited     int
}

func (c *localCopy) visit() error {
	c.visited++
	if c.visited > maxTransferTreeEntries {
		return ErrTraversalLimit
	}
	return nil
}

func (c *localCopy) report(delta int64) error {
	c.transferred += delta
	if c.progress == nil {
		return nil
	}
	return c.progress(c.transferred)
}

func (c *localCopy) put(ctx context.Context, source, target string, info fs.FileInfo) (resultErr error) {
	if err := c.visit(); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if info.IsDir() {
		if targetInfo, err := c.remote.Lstat(target); err == nil {
			if err := c.published.existingEntryError(target, c.overwrite); err != nil {
				return err
			}
			if !targetInfo.IsDir() {
				return differentKindError(target)
			}
		} else if errors.Is(err, fs.ErrNotExist) {
			if err := c.remote.Mkdir(target); err != nil {
				return err
			}
		} else {
			return err
		}
		c.published.record(target)
		directory, err := c.root.Open(source)
		if err != nil {
			return err
		}
		defer directory.Close()
		children, err := directory.Readdir(0)
		if err != nil {
			return err
		}
		for _, child := range children {
			childSource := path.Join(source, child.Name())
			if !ValidLocalChildName(child.Name()) {
				return ErrInvalidPath
			}
			if c.exclusions.excludesChild(c.sourceRoot, childSource) {
				if err := c.visit(); err != nil {
					return err
				}
				continue
			}
			checked, err := checkLocal(c.root, childSource, false)
			if err != nil {
				return err
			}
			if err := c.put(ctx, childSource, path.Join(target, child.Name()), checked); err != nil {
				return err
			}
		}
		return nil
	}
	if !info.Mode().IsRegular() {
		return ErrUnsupportedEntry
	}
	input, err := c.root.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	hidden := false
	if existing, err := c.remote.Lstat(target); err == nil {
		if err := c.published.existingEntryError(target, c.overwrite); err != nil {
			return err
		}
		hidden = existing.Mode().IsRegular() && needsHidingUntilPublished(existing.Mode())
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	temporary, err := c.service.temporaryPath(target)
	if err != nil {
		return err
	}
	output, err := c.remote.Create(temporary)
	if err != nil {
		return err
	}
	published := false
	defer func() {
		if !published {
			unpublished := unpublishedFile{service: c.service, alias: c.alias, remote: c.remote, path: temporary}
			resultErr = errors.Join(resultErr, unpublished.remove(ctx))
		}
	}()
	unfinished := temporaryFile{remote: c.remote, path: temporary, writer: output}
	if hidden {
		if err := hideUnfinishedFile(unfinished); err != nil {
			return errors.Join(err, output.Close())
		}
	}
	written, copyErr := copyContext(ctx, &progressWriter{Writer: c.service.transferWriter(ctx, output), report: c.report}, input, info.Size())
	var inheritErr error
	if copyErr == nil && c.overwrite {
		// 権限は開いているハンドルで付けるので（temporaryFile.setPermissions）、閉じる前に引き継ぐ。
		inheritErr = inheritReplacedAttributes(unfinished, target)
	}
	closeErr := output.Close()
	if copyErr != nil {
		return copyErr
	}
	if inheritErr != nil {
		return inheritErr
	}
	if closeErr != nil {
		return closeErr
	}
	if written != info.Size() {
		return ErrConflict
	}
	after, err := checkLocal(c.root, source, false)
	if err != nil || metadataRevision(info) != metadataRevision(after) {
		return ErrConflict
	}
	if err := c.publishRemote(temporary, target); err != nil {
		return err
	}
	published = true
	c.published.record(target)
	// The source's time is set only after publishing: until then the
	// temporary must keep the time of its last write, or a delete or move
	// of the folder would take it for an abandoned one (isAbandonedTemporary).
	return c.remote.Chtimes(target, info.ModTime())
}

// publishRemote は、書き終えた一時ファイルを target の名前にする。
func (c *localCopy) publishRemote(temporary, target string) error {
	if !c.overwrite {
		return c.remote.Rename(temporary, target)
	}
	return c.remote.Replace(temporary, target)
}

func (c *localCopy) get(ctx context.Context, source, target string, info fs.FileInfo) error {
	if err := c.visit(); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	existing, err := checkLocal(c.root, target, true)
	if err != nil {
		return err
	}
	if existing != nil {
		if err := c.published.existingEntryError(target, c.overwrite); err != nil {
			return err
		}
	}
	if info.IsDir() {
		if existing != nil && !existing.IsDir() {
			return differentKindError(target)
		}
		if existing == nil {
			if err := c.root.Mkdir(target, info.Mode().Perm()|downloadedFolderOwnerAccess); err != nil {
				return err
			}
		}
		c.published.record(target)
		children, err := readChildren(ctx, c.remote, source)
		if err != nil {
			return err
		}
		for _, child := range children {
			if isInternalName(child.Name()) {
				continue
			}
			if !ValidLocalChildName(child.Name()) {
				return ErrInvalidPath
			}
			if c.exclusions.excludesChild(c.sourceRoot, path.Join(source, child.Name())) {
				if err := c.visit(); err != nil {
					return err
				}
				continue
			}
			if err := c.get(ctx, path.Join(source, child.Name()), path.Join(target, child.Name()), child); err != nil {
				return err
			}
		}
		return nil
	}
	if !info.Mode().IsRegular() {
		return ErrUnsupportedEntry
	}
	if existing != nil && !existing.Mode().IsRegular() {
		return differentKindError(target)
	}
	input, err := c.remote.Open(source)
	if err != nil {
		return err
	}
	defer input.Close()
	suffix, err := newLocalSuffix()
	if err != nil {
		return err
	}
	temporary := path.Join(path.Dir(target), ".sshc-download-"+suffix)
	output, err := c.root.OpenFile(temporary, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer c.root.Remove(temporary)
	written, copyErr := copyContext(ctx, &progressWriter{Writer: c.service.transferWriter(ctx, output), report: c.report}, input, info.Size())
	syncErr := output.Sync()
	closeErr := output.Close()
	if copyErr != nil {
		return copyErr
	}
	if syncErr != nil {
		return syncErr
	}
	if closeErr != nil {
		return closeErr
	}
	if written != info.Size() {
		return ErrConflict
	}
	after, err := c.remote.Lstat(source)
	if err != nil || metadataRevision(info) != metadataRevision(after) {
		return ErrConflict
	}
	if err := c.root.Chtimes(temporary, info.ModTime(), info.ModTime()); err != nil {
		return err
	}
	// The download can take long enough for the target to change meanwhile, so
	// the decision about an existing entry is made again right before publish.
	current, err := checkLocal(c.root, target, true)
	if err != nil {
		return err
	}
	if current != nil {
		if err := c.published.existingEntryError(target, c.overwrite); err != nil {
			return err
		}
		if !current.Mode().IsRegular() {
			return differentKindError(target)
		}
		// 既存のファイルの権限を残す。0600 は、新しく作るファイルの権限である。
		if err := inheritLocalPermissions(c.root, temporary, current); err != nil {
			return err
		}
	}
	if !c.overwrite {
		if err := publishLocalWithoutReplace(c.root, temporary, target); err != nil {
			return err
		}
	} else if err := c.root.Rename(temporary, target); err != nil {
		return err
	}
	c.published.record(target)
	return nil
}

func newLocalSuffix() (string, error) {
	var suffix [12]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(suffix[:]), nil
}
