package sftp

import (
	"context"
	"errors"
	"io/fs"
	"path"
	"sort"
	"strings"
	"unicode/utf8"
)

// Read-only views of a remote tree: listings, stat, bounded search and
// the directory totals shown before a large copy.

func (s Service) ListDirectory(ctx context.Context, alias, remotePath string) (Listing, error) {
	var cleaned string
	var err error
	belowHome, fromHome := cutRemoteHomePrefix(remotePath)
	if !fromHome {
		cleaned, err = cleanPublicPath(remotePath, true)
		if err != nil {
			return Listing{}, err
		}
	}
	remote, err := s.openRequest(ctx, alias)
	if err != nil {
		return Listing{}, err
	}
	defer remote.Close()
	if fromHome {
		workingDirectory, err := remote.Getwd(ctx)
		if err != nil {
			return Listing{}, err
		}
		cleaned, err = cleanPublicPath(path.Join(workingDirectory, belowHome), true)
		if err != nil {
			return Listing{}, err
		}
	}

	infos, err := readChildren(ctx, remote, cleaned)
	if err != nil {
		return Listing{}, err
	}
	entries := make([]Entry, 0, len(infos))
	for _, info := range infos {
		if isInternalName(info.Name()) {
			continue
		}
		entries = append(entries, entryFrom(cleaned, info))
	}
	describeLinks(remote, entries)
	sortListing(entries)
	return Listing{Path: cleaned, Entries: entries}, nil
}

// cutRemoteHomePrefix reports whether remotePath starts at the directory the
// SFTP server logs the user into, which is the home directory on most servers,
// and returns the part below it. An empty path, `~` and `~/…` start there, as
// they do in an OpenSSH shell; `~user` is not expanded and stays a relative
// path, which a listing refuses. The listing answers with the absolute path, so
// the pane shows where `~` led.
func cutRemoteHomePrefix(remotePath string) (string, bool) {
	switch {
	case remotePath == "" || remotePath == "~":
		return "", true
	case strings.HasPrefix(remotePath, "~/"):
		return strings.TrimPrefix(remotePath, "~/"), true
	}
	return "", false
}

// sortListing puts what opens as a folder first, then orders by name without
// regard to case. The remote and the local pane share this order.
func sortListing(entries []Entry) {
	sort.Slice(entries, func(left, right int) bool {
		if entries[left].opensAsDirectory() && !entries[right].opensAsDirectory() {
			return true
		}
		if !entries[left].opensAsDirectory() && entries[right].opensAsDirectory() {
			return false
		}
		leftName, rightName := strings.ToLower(entries[left].Name), strings.ToLower(entries[right].Name)
		if leftName == rightName {
			return entries[left].Name < entries[right].Name
		}
		return leftName < rightName
	})
}

// Search は、あるディレクトリ配下から名前に query を含む項目を集める。
//
// symlink の中は探さない。辿れば輪に入りうるし、同じ実体を別の名前で二度返す。見つかった symlink 自身は、
// ListDirectory と同じく、リンク先の種別まで返す。返さないと、画面は切れたリンクとして扱い、開くことも編集もできない。
func (s Service) Search(ctx context.Context, options SearchOptions) (SearchResult, error) {
	alias, remotePath, query := options.Alias, options.Path, options.Query
	needle := strings.ToLower(strings.TrimSpace(query))
	if needle == "" || len(needle) > MaxSearchQueryBytes {
		return SearchResult{}, ErrInvalidQuery
	}
	if options.Mode == SearchContent {
		if !utf8.ValidString(query) || strings.ContainsAny(query, "\x00\r\n") || len(query) > MaxSearchQueryBytes {
			return SearchResult{}, ErrInvalidQuery
		}
		return s.searchContents(ctx, options)
	}
	if options.Mode != "" && options.Mode != SearchName {
		return SearchResult{}, ErrInvalidQuery
	}
	root, err := cleanPublicPath(remotePath, true)
	if err != nil {
		return SearchResult{}, err
	}
	remote, err := s.openRequest(ctx, alias)
	if err != nil {
		return SearchResult{}, err
	}
	defer remote.Close()

	result := SearchResult{Path: root, Query: query}
	err = walkBoundedTree(ctx, remote, boundedTreeWalk{
		root: root,
		// 読めない枝は飛ばす。権限のない一つのディレクトリで検索全体を落とすほうが、
		// ユーザーにとって役に立たない。
		skipUnreadable: func() { result.Truncated = true },
		visit: func(directory string, child fs.FileInfo) error {
			entry := entryFrom(directory, child)
			if !strings.Contains(strings.ToLower(entry.Name), needle) {
				return nil
			}
			if len(result.Entries) >= maxSearchResults {
				result.Truncated = true
				return errStopWalk
			}
			result.Entries = append(result.Entries, entry)
			return nil
		},
	})
	if errors.Is(err, ErrTraversalLimit) {
		result.Truncated = true
	} else if err != nil {
		return SearchResult{}, err
	}
	// 走査の途中で1件ずつ読むと往復が直列になるので、集め終えてから並べて読む。
	describeLinks(remote, result.Entries)
	return result, nil
}

// DirectoryStats totals regular files below a directory without following
// symlinks. It shares the search traversal budget so a properties dialog can
// never start an unbounded walk of a remote filesystem.
func (s Service) DirectoryStats(ctx context.Context, alias, remotePath string) (DirectoryStats, error) {
	root, err := cleanPublicPath(remotePath, false)
	if err != nil {
		return DirectoryStats{}, err
	}
	remote, err := s.openRequest(ctx, alias)
	if err != nil {
		return DirectoryStats{}, err
	}
	defer remote.Close()
	info, err := remote.Lstat(root)
	if err != nil {
		return DirectoryStats{}, err
	}
	if !info.IsDir() {
		return DirectoryStats{}, ErrNotDirectory
	}

	result := DirectoryStats{Path: root, Directories: 1}
	err = walkBoundedTree(ctx, remote, boundedTreeWalk{
		root:           root,
		skipUnreadable: func() { result.Truncated = true },
		visit: func(_ string, child fs.FileInfo) error {
			switch {
			case child.Mode().IsRegular():
				result.Files++
				if child.Size() >= 0 && result.Bytes <= int64(^uint64(0)>>1)-child.Size() {
					result.Bytes += child.Size()
				} else {
					result.Truncated = true
				}
			case child.IsDir():
				result.Directories++
			}
			return nil
		},
	})
	if errors.Is(err, ErrTraversalLimit) {
		result.Truncated = true
	} else if err != nil {
		return DirectoryStats{}, err
	}
	return result, nil
}

func (s Service) Stat(ctx context.Context, alias, remotePath string) (Entry, error) {
	cleaned, err := cleanPublicPath(remotePath, true)
	if err != nil {
		return Entry{}, err
	}
	remote, err := s.openRequest(ctx, alias)
	if err != nil {
		return Entry{}, err
	}
	defer remote.Close()
	info, err := remote.Lstat(cleaned)
	if err != nil {
		return Entry{}, err
	}
	entries := []Entry{entryAtPath(cleaned, info)}
	describeLinks(remote, entries)
	return entries[0], nil
}
