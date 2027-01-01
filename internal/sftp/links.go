package sftp

import (
	"errors"
	"io/fs"
	"path"
	"slices"
	"strings"
	"sync"
)

// Symlinks are shown as what they point to when a person opens them, while
// recursive operations (copy, move, delete, archive, search) keep treating
// them as links so that a loop or an escape from the tree stays impossible.

// A link chain longer than this is treated as a loop.
const maxLinkHops = 16

// Listing a directory of symlinks costs two round trips per link; this many
// links are resolved at the same time.
const linkResolveParallelism = 8

var ErrLinkLoop = errors.New("symlink chain is too long")

// linkResolver は、シンボリックリンクを最後までたどる。複数の goroutine から同時に使える。
type linkResolver struct {
	remote Remote
	mutex  sync.Mutex
	// directories は、フォルダの実体のパスの問い合わせである。同じフォルダにある多くのリンク（node_modules/.bin など）が
	// 1回の問い合わせを共有する。
	directories map[string]func() (string, error)
}

func newLinkResolver(remote Remote) *linkResolver {
	return &linkResolver{remote: remote, directories: make(map[string]func() (string, error))}
}

// follow は、remotePath から始まるシンボリックリンクをたどり、最後にある項目のパスと属性を返す。リンクでないパスは
// そのまま返す。
func (r *linkResolver) follow(remotePath string) (string, fs.FileInfo, error) {
	current := remotePath
	for hop := 0; hop <= maxLinkHops; hop++ {
		info, err := r.remote.Lstat(current)
		if err != nil {
			return "", nil, err
		}
		if info.Mode()&fs.ModeSymlink == 0 {
			return current, info, nil
		}
		target, err := r.remote.ReadLink(current)
		if err != nil {
			return "", nil, err
		}
		current = r.targetPath(current, target)
	}
	return "", nil, ErrLinkLoop
}

// targetPath は、linkPath にあるリンクの行き先 target の絶対パスを返す。
//
// サーバーは、行き先の「..」を、リンクのあるフォルダの実体から数える。フォルダへのリンクを通ったパスの文字列の上で
// 縮めると、別の場所になり、そこに同じ名前のファイルがあれば、それを読み書きしてしまう。
func (r *linkResolver) targetPath(linkPath, target string) string {
	if path.IsAbs(target) {
		return path.Clean(target)
	}
	directory := path.Dir(linkPath)
	if slices.Contains(strings.Split(target, "/"), "..") {
		// 実体を答えられないサーバーでは、パスの文字列から求める。
		if resolved, err := r.realDirectory(directory); err == nil {
			directory = resolved
		}
	}
	return path.Join(directory, target)
}

func (r *linkResolver) realDirectory(directory string) (string, error) {
	r.mutex.Lock()
	resolve, asked := r.directories[directory]
	if !asked {
		resolve = sync.OnceValues(func() (string, error) { return resolveRealPath(r.remote, directory) })
		r.directories[directory] = resolve
	}
	r.mutex.Unlock()
	return resolve()
}

// fileLocation is a file a person opened by one path while its bytes live at
// another: `shown` is the path they named and the one their pane keeps
// showing; `stored` is where a symlink chain ends and the bytes are read
// from and written to. Both are the same path for anything but a symlink.
type fileLocation struct {
	shown  string
	stored string
}

// locateFile resolves the path a single-file read or write acts on. The
// resolved path is held to the same rules as a path named directly.
func locateFile(remote Remote, cleaned string) (fileLocation, error) {
	resolved, _, err := newLinkResolver(remote).follow(cleaned)
	if err != nil {
		return fileLocation{}, err
	}
	if resolved == cleaned {
		return fileLocation{shown: cleaned, stored: cleaned}, nil
	}
	stored, err := cleanPublicPath(resolved, false)
	if err != nil {
		return fileLocation{}, err
	}
	return fileLocation{shown: cleaned, stored: stored}, nil
}

func linkTargetTypeOf(info fs.FileInfo) LinkTargetType {
	switch {
	case info.IsDir():
		return LinkTargetDirectory
	case info.Mode().IsRegular():
		return LinkTargetFile
	}
	return LinkTargetOther
}

// describeLinks fills in, for every symlink in entries, where it points and
// what kind of entry that is. A link whose target cannot be read keeps an
// empty TargetType, which the UI shows as a broken link.
func describeLinks(remote Remote, entries []Entry) {
	resolver := newLinkResolver(remote)
	var pending sync.WaitGroup
	slots := make(chan struct{}, linkResolveParallelism)
	for index := range entries {
		if entries[index].Type != EntrySymlink {
			continue
		}
		pending.Add(1)
		slots <- struct{}{}
		go func(entry *Entry) {
			defer pending.Done()
			defer func() { <-slots }()
			if target, err := remote.ReadLink(entry.Path); err == nil {
				entry.LinkTarget = target
				entry.Revision = symlinkRevision(entry.Revision, target)
			}
			_, info, err := resolver.follow(entry.Path)
			if err != nil {
				return
			}
			entry.describeTarget(info)
		}(&entries[index])
	}
	pending.Wait()
}

// describeTarget records what a symlink chain ends at. A link to a file
// transfers as that file, so the size and time a person sees, and a copy is
// given, are the file's own.
func (entry *Entry) describeTarget(target fs.FileInfo) {
	entry.TargetType = linkTargetTypeOf(target)
	if target.Mode().IsRegular() {
		entry.Size = target.Size()
		entry.ModifiedAt = target.ModTime().UTC()
	}
}
