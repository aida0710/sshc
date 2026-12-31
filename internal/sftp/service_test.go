package sftp_test

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path"
	"slices"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"sshc/internal/sftp"
	"sshc/internal/validate"
)

var testTime = time.Date(2026, 8, 24, 7, 0, 0, 0, time.UTC)

type node struct {
	name    string
	mode    fs.FileMode
	content []byte
	modTime time.Time
}

func (n node) Name() string       { return n.name }
func (n node) Size() int64        { return int64(len(n.content)) }
func (n node) Mode() fs.FileMode  { return n.mode }
func (n node) ModTime() time.Time { return n.modTime }
func (n node) IsDir() bool        { return n.mode.IsDir() }
func (n node) Sys() any           { return nil }

type fileInfoWithSize struct {
	fs.FileInfo
	size int64
}

func (info fileInfoWithSize) Size() int64 { return info.size }

type sizeReportingRemote struct {
	*fakeRemote
	size int64
}

type pipelinedReadRemote struct {
	*fakeRemote
	usedWriteTo  bool
	reportedSize *int64
}

type pipelinedReadFile struct {
	*bytes.Reader
	usedWriteTo *bool
}

func (file *pipelinedReadFile) Close() error { return nil }

func (file *pipelinedReadFile) WriteTo(destination io.Writer) (int64, error) {
	*file.usedWriteTo = true
	return file.Reader.WriteTo(destination)
}

func (remote *pipelinedReadRemote) Open(candidate string) (io.ReadCloser, error) {
	node, ok := remote.nodes[candidate]
	if !ok {
		return nil, fs.ErrNotExist
	}
	return &pipelinedReadFile{Reader: bytes.NewReader(node.content), usedWriteTo: &remote.usedWriteTo}, nil
}

func (remote *pipelinedReadRemote) Lstat(candidate string) (fs.FileInfo, error) {
	info, err := remote.fakeRemote.Lstat(candidate)
	if err != nil || remote.reportedSize == nil {
		return info, err
	}
	return fileInfoWithSize{FileInfo: info, size: *remote.reportedSize}, nil
}

func (remote *sizeReportingRemote) Lstat(candidate string) (fs.FileInfo, error) {
	info, err := remote.fakeRemote.Lstat(candidate)
	if err != nil {
		return nil, err
	}
	return fileInfoWithSize{FileInfo: info, size: remote.size}, nil
}

type fakeRemote struct {
	nodes        map[string]node
	workingDir   string
	closed       bool
	replacements [][2]string
	renames      [][2]string
	removals     []string
	replaceErr   error
	replaceHook  func()
	renameHook   func()
	closeHook    func()
	removeErr    error
	removeHook   func(string)
	writeErr     error
	// tornWriteErr makes a seekable write land every byte and still report
	// failure after half of them, the way a pipelined SFTP write fails.
	tornWriteErr error
	createHook   func()
	openHook     func(string)
	lstatHook    func(string) error
	readDirHook  func(string) error
	tick         int
}

func remoteWith(entries map[string]node) *fakeRemote {
	if entries == nil {
		entries = make(map[string]node)
	}
	if _, ok := entries["/"]; !ok {
		entries["/"] = node{name: "/", mode: fs.ModeDir | 0o755, modTime: testTime}
	}
	return &fakeRemote{nodes: entries}
}

func (r *fakeRemote) Close() error {
	if r.closeHook != nil {
		r.closeHook()
	}
	r.closed = true
	return nil
}

func (r *fakeRemote) Getwd(ctx context.Context) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if r.workingDir == "" {
		return "/", nil
	}
	return r.workingDir, nil
}

// maxFakeLinkHops bounds the links RealPath follows, as ELOOP does on a server.
const maxFakeLinkHops = 40

var errFakeLinkLoop = errors.New("too many levels of symbolic links")

// RealPath resolves candidate as OpenSSH's sftp-server does: each folder on
// the way must exist and symbolic links are followed, while the last name may
// be missing. A link node holds its target as content; a relative target
// starts at the folder holding the link.
func (r *fakeRemote) RealPath(candidate string) (string, error) {
	resolved := "/"
	pending := strings.Split(candidate, "/")
	hops := 0
	for len(pending) > 0 {
		name := pending[0]
		pending = pending[1:]
		switch name {
		case "", ".":
			continue
		case "..":
			resolved = path.Dir(resolved)
			continue
		}
		next := path.Join(resolved, name)
		info, ok := r.nodes[next]
		if !ok && onlyEmptyNames(pending) {
			return next, nil
		}
		if !ok {
			return "", fs.ErrNotExist
		}
		if info.mode&fs.ModeSymlink == 0 {
			resolved = next
			continue
		}
		hops++
		if hops > maxFakeLinkHops {
			return "", errFakeLinkLoop
		}
		if path.IsAbs(string(info.content)) {
			resolved = "/"
		}
		pending = append(strings.Split(string(info.content), "/"), pending...)
	}
	return resolved, nil
}

// onlyEmptyNames reports whether the names left of a path name nothing more,
// as the trailing "" of "/work/" and a trailing "." do.
func onlyEmptyNames(names []string) bool {
	for _, name := range names {
		if name != "" && name != "." {
			return false
		}
	}
	return true
}

func (r *fakeRemote) ReadDir(ctx context.Context, directory string) ([]fs.FileInfo, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if r.readDirHook != nil {
		if err := r.readDirHook(directory); err != nil {
			return nil, err
		}
	}
	if info, ok := r.nodes[directory]; !ok {
		return nil, fs.ErrNotExist
	} else if !info.IsDir() {
		return nil, fs.ErrInvalid
	}
	var infos []fs.FileInfo
	for candidate, info := range r.nodes {
		if candidate != directory && path.Dir(candidate) == directory {
			infos = append(infos, info)
		}
	}
	sort.Slice(infos, func(i, j int) bool { return infos[i].Name() < infos[j].Name() })
	return infos, nil
}

func (r *fakeRemote) Lstat(candidate string) (fs.FileInfo, error) {
	if r.lstatHook != nil {
		if err := r.lstatHook(candidate); err != nil {
			return nil, err
		}
	}
	info, ok := r.nodes[candidate]
	if !ok {
		return nil, fs.ErrNotExist
	}
	return info, nil
}

func (r *fakeRemote) Chtimes(candidate string, modified time.Time) error {
	info, ok := r.nodes[candidate]
	if !ok {
		return fs.ErrNotExist
	}
	info.modTime = modified
	r.nodes[candidate] = info
	return nil
}

func (r *fakeRemote) ReadLink(candidate string) (string, error) {
	info, ok := r.nodes[candidate]
	if !ok {
		return "", fs.ErrNotExist
	}
	if info.mode&fs.ModeSymlink == 0 {
		return "", fs.ErrInvalid
	}
	return string(info.content), nil
}

func (r *fakeRemote) Open(candidate string) (io.ReadCloser, error) {
	if r.openHook != nil {
		r.openHook(candidate)
	}
	info, ok := r.nodes[candidate]
	if !ok {
		return nil, fs.ErrNotExist
	}
	return io.NopCloser(bytes.NewReader(info.content)), nil
}

// requireWritableParent refuses to add an entry to a folder without owner
// write, as a POSIX server running as a non-root user does.
func (r *fakeRemote) requireWritableParent(candidate string) error {
	if parent, ok := r.nodes[path.Dir(candidate)]; ok && parent.mode.Perm()&0o200 == 0 {
		return fs.ErrPermission
	}
	return nil
}

func (r *fakeRemote) Create(candidate string) (io.WriteCloser, error) {
	if err := r.requireWritableParent(candidate); err != nil {
		return nil, err
	}
	r.nodes[candidate] = node{name: path.Base(candidate), mode: 0o666, modTime: testTime}
	if r.createHook != nil {
		r.createHook()
	}
	return &fakeWriter{remote: r, path: candidate}, nil
}

func (r *fakeRemote) OpenFile(candidate string, flags int) (sftp.WriteSeekCloser, error) {
	if flags == os.O_WRONLY|os.O_CREATE|os.O_EXCL {
		if _, exists := r.nodes[candidate]; exists {
			return nil, fs.ErrExist
		}
		r.nodes[candidate] = node{name: path.Base(candidate), mode: 0o666, modTime: r.now()}
		return &fakeSeekWriter{remote: r, path: candidate}, nil
	}
	if flags != os.O_WRONLY {
		return nil, fs.ErrInvalid
	}
	info, ok := r.nodes[candidate]
	if !ok {
		return nil, fs.ErrNotExist
	}
	return &fakeSeekWriter{remote: r, path: candidate, contents: append([]byte(nil), info.content...)}, nil
}

func (r *fakeRemote) Mkdir(candidate string) error {
	if _, ok := r.nodes[candidate]; ok {
		return fs.ErrExist
	}
	if err := r.requireWritableParent(candidate); err != nil {
		return err
	}
	r.nodes[candidate] = node{name: path.Base(candidate), mode: fs.ModeDir | 0o755, modTime: r.now()}
	return nil
}

func (r *fakeRemote) Chmod(candidate string, mode fs.FileMode) error {
	info, ok := r.nodes[candidate]
	if !ok {
		return fs.ErrNotExist
	}
	// SFTP SETSTAT changes permissions only; the entry keeps its type.
	info.mode = info.mode.Type() | mode&^fs.ModeType
	r.nodes[candidate] = info
	return nil
}

func (r *fakeRemote) CheckChmodNoFollow() error { return nil }

func (r *fakeRemote) ChmodNoFollow(candidate string, mode fs.FileMode) error {
	info, err := r.Lstat(candidate)
	if err != nil {
		return err
	}
	if info.Mode()&fs.ModeSymlink != 0 {
		return sftp.ErrConflict
	}
	return r.Chmod(candidate, mode)
}

func (r *fakeRemote) Replace(from, to string) error {
	r.replacements = append(r.replacements, [2]string{from, to})
	if r.replaceHook != nil {
		r.replaceHook()
	}
	if r.replaceErr != nil {
		return r.replaceErr
	}
	return r.move(from, to)
}

// Rename は OpenSSH の sftp-server と同じく、既存の移動先を上書きしない。
func (r *fakeRemote) Rename(from, to string) error {
	r.renames = append(r.renames, [2]string{from, to})
	if r.renameHook != nil {
		r.renameHook()
	}
	if _, exists := r.nodes[to]; exists {
		return fs.ErrExist
	}
	return r.move(from, to)
}

func (r *fakeRemote) move(from, to string) error {
	info, ok := r.nodes[from]
	if !ok {
		return fs.ErrNotExist
	}
	delete(r.nodes, from)
	info.name = path.Base(to)
	// A rename keeps the modification time, as POSIX renames do.
	r.nodes[to] = info
	// A folder takes its whole subtree along.
	for candidate, descendant := range r.nodes {
		if strings.HasPrefix(candidate, from+"/") {
			delete(r.nodes, candidate)
			r.nodes[to+strings.TrimPrefix(candidate, from)] = descendant
		}
	}
	return nil
}

func (r *fakeRemote) Remove(candidate string) error {
	r.removals = append(r.removals, candidate)
	if r.removeHook != nil {
		r.removeHook(candidate)
	}
	if r.removeErr != nil {
		return r.removeErr
	}
	if _, ok := r.nodes[candidate]; !ok {
		return fs.ErrNotExist
	}
	delete(r.nodes, candidate)
	return nil
}

func (r *fakeRemote) RemoveDirectory(candidate string) error {
	for existing := range r.nodes {
		if existing != candidate && path.Dir(existing) == candidate {
			return errors.New("directory not empty")
		}
	}
	return r.Remove(candidate)
}

func (r *fakeRemote) now() time.Time {
	r.tick++
	return testTime.Add(time.Duration(r.tick) * time.Second)
}

type fakeWriter struct {
	remote *fakeRemote
	path   string
	buffer bytes.Buffer
	closed bool
}

type fakeSeekWriter struct {
	remote   *fakeRemote
	path     string
	contents []byte
	offset   int64
	closed   bool
}

func (w *fakeSeekWriter) Seek(offset int64, whence int) (int64, error) {
	if whence != io.SeekStart || offset < 0 {
		return 0, fs.ErrInvalid
	}
	w.offset = offset
	return offset, nil
}

func (w *fakeSeekWriter) Write(contents []byte) (int, error) {
	end := w.offset + int64(len(contents))
	if end > int64(len(w.contents)) {
		w.contents = append(w.contents, make([]byte, end-int64(len(w.contents)))...)
	}
	copy(w.contents[w.offset:end], contents)
	w.offset = end
	if w.remote.tornWriteErr != nil {
		return len(contents) / 2, w.remote.tornWriteErr
	}
	return len(contents), nil
}

func (w *fakeSeekWriter) Truncate(size int64) error {
	if size < 0 {
		return fs.ErrInvalid
	}
	if size < int64(len(w.contents)) {
		w.contents = w.contents[:size]
	} else if size > int64(len(w.contents)) {
		w.contents = append(w.contents, make([]byte, size-int64(len(w.contents)))...)
	}
	if w.offset > size {
		w.offset = size
	}
	return nil
}

func (w *fakeSeekWriter) Close() error {
	if w.closed {
		return nil
	}
	w.closed = true
	info := w.remote.nodes[w.path]
	info.content = append([]byte(nil), w.contents...)
	info.modTime = w.remote.now()
	w.remote.nodes[w.path] = info
	return nil
}

func (w *fakeWriter) Write(contents []byte) (int, error) {
	if w.remote.writeErr != nil {
		return 0, w.remote.writeErr
	}
	return w.buffer.Write(contents)
}

func (w *fakeWriter) Close() error {
	if w.closed {
		return nil
	}
	w.closed = true
	info := w.remote.nodes[w.path]
	info.content = append([]byte(nil), w.buffer.Bytes()...)
	info.modTime = w.remote.now()
	w.remote.nodes[w.path] = info
	return nil
}

func serviceFor(remote *fakeRemote) sftp.Service {
	return sftp.Service{
		Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil },
		TemporaryPath: func(target string) (string, error) {
			return path.Join(path.Dir(target), ".upload.sshc.tmp"), nil
		},
	}
}

func file(name, contents string, mode fs.FileMode) node {
	return node{name: name, content: []byte(contents), mode: mode, modTime: testTime}
}

func directory(name string) node {
	return node{name: name, mode: fs.ModeDir | 0o755, modTime: testTime}
}

func TestListAndStatExposeStableMetadata(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/home":          directory("home"),
		"/home/z.txt":    file("z.txt", "z", 0o640),
		"/home/projects": directory("projects"),
		"/home/a.txt":    file("a.txt", "alpha", 0o600),
	})
	service := serviceFor(remote)

	listing, err := service.ListDirectory(context.Background(), "edge", "/home/./")
	if err != nil {
		t.Fatalf("ListDirectory() = %v", err)
	}
	entries := listing.Entries
	got := []string{entries[0].Name, entries[1].Name, entries[2].Name}
	want := []string{"projects", "a.txt", "z.txt"}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Fatalf("names = %v, want %v", got, want)
	}
	if entries[0].Type != sftp.EntryDirectory || entries[1].Type != sftp.EntryFile {
		t.Fatalf("entry types = %#v", entries)
	}
	if !strings.HasPrefix(entries[1].Revision, "meta-sha256:") {
		t.Fatalf("revision = %q", entries[1].Revision)
	}

	entry, err := service.Stat(context.Background(), "edge", "/home/a.txt")
	if err != nil {
		t.Fatalf("Stat() = %v", err)
	}
	if entry.Path != "/home/a.txt" || entry.Mode.Perm() != 0o600 || entry.Size != 5 {
		t.Fatalf("entry = %#v", entry)
	}
	if !remote.closed {
		t.Fatal("remote was not closed")
	}
}

func TestListDirectoryUsesRemoteWorkingDirectoryWhenPathIsOmitted(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/home":            directory("home"),
		"/home/aida":       directory("aida"),
		"/home/aida/notes": file("notes", "hello", 0o600),
	})
	remote.workingDir = "/home/aida/./"

	listing, err := serviceFor(remote).ListDirectory(t.Context(), "edge", "")
	if err != nil {
		t.Fatalf("ListDirectory() = %v", err)
	}
	if listing.Path != "/home/aida" {
		t.Fatalf("path = %q, want /home/aida", listing.Path)
	}
	if len(listing.Entries) != 1 || listing.Entries[0].Path != "/home/aida/notes" {
		t.Fatalf("entries = %#v", listing.Entries)
	}
}

func TestListDirectoryStartsATildePathAtTheRemoteWorkingDirectory(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/home":                 directory("home"),
		"/home/aida":            directory("aida"),
		"/home/aida/logs":       directory("logs"),
		"/home/aida/logs/a.log": file("a.log", "hello", 0o600),
		"/home/shared":          directory("shared"),
	})
	remote.workingDir = "/home/aida"
	service := serviceFor(remote)

	for typed, want := range map[string]string{
		"~":             "/home/aida",
		"~/":            "/home/aida",
		"~/logs":        "/home/aida/logs",
		"~/logs/":       "/home/aida/logs",
		"~/../shared":   "/home/shared",
		"~/./logs/../.": "/home/aida",
	} {
		listing, err := service.ListDirectory(t.Context(), "edge", typed)
		if err != nil {
			t.Fatalf("ListDirectory(%q) = %v", typed, err)
		}
		if listing.Path != want {
			t.Errorf("ListDirectory(%q).Path = %q, want %q", typed, listing.Path, want)
		}
	}
}

func TestListDirectoryRefusesAnotherUsersTildeBeforeConnecting(t *testing.T) {
	opened := 0
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
		opened++
		return remoteWith(nil), nil
	}}
	for _, typed := range []string{"~aida", "~aida/logs", "logs/~"} {
		if _, err := service.ListDirectory(t.Context(), "edge", typed); !errors.Is(err, sftp.ErrInvalidPath) {
			t.Errorf("ListDirectory(%q) = %v, want ErrInvalidPath", typed, err)
		}
	}
	if opened != 0 {
		t.Errorf("a refused path opened %d connections", opened)
	}
}

func TestReadTextAcceptsUTF8AndRejectsBinaryOrLargeFiles(t *testing.T) {
	t.Run("utf8", func(t *testing.T) {
		remote := remoteWith(map[string]node{"/メモ.txt": file("メモ.txt", "一行目\n", 0o640)})
		text, err := serviceFor(remote).ReadText(context.Background(), "edge", "/メモ.txt")
		if err != nil {
			t.Fatalf("ReadText() = %v", err)
		}
		if text.Contents != "一行目\n" || !strings.HasPrefix(text.Revision, "content-sha256:") {
			t.Fatalf("text = %#v", text)
		}
	})

	tests := []struct {
		name     string
		contents []byte
		want     error
	}{
		{name: "nul", contents: []byte("before\x00after"), want: sftp.ErrNotUTF8},
		{name: "invalid utf8", contents: []byte{0xff, 0xfe}, want: sftp.ErrNotUTF8},
		{name: "too large", contents: bytes.Repeat([]byte("x"), sftp.MaxEditableFileBytes+1), want: sftp.ErrTextTooLarge},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			remote := remoteWith(map[string]node{"/file": {
				name: "file", content: test.contents, mode: 0o600, modTime: testTime,
			}})
			_, err := serviceFor(remote).ReadText(context.Background(), "edge", "/file")
			if !errors.Is(err, test.want) {
				t.Fatalf("ReadText() = %v, want %v", err, test.want)
			}
		})
	}
}

func TestReadPreviewNamesTheTypeFromTheBytesAndRefusesEverythingElse(t *testing.T) {
	png := append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte("d"), 32)...)

	t.Run("png named as text", func(t *testing.T) {
		// 拡張子は中身について何も言わない。中身が PNG なら PNG と名乗る。
		remote := remoteWith(map[string]node{"/photo.txt": {name: "photo.txt", content: png, mode: 0o644, modTime: testTime}})
		preview, err := serviceFor(remote).ReadPreview(context.Background(), "edge", "/photo.txt")
		if err != nil {
			t.Fatalf("ReadPreview() = %v", err)
		}
		if preview.ContentType != "image/png" || !bytes.Equal(preview.Contents, png) {
			t.Fatalf("preview = %q %d bytes", preview.ContentType, len(preview.Contents))
		}
		if preview.Entry.Path != "/photo.txt" || !strings.HasPrefix(preview.Revision, "content-sha256:") {
			t.Fatalf("entry = %#v revision = %q", preview.Entry, preview.Revision)
		}
	})

	t.Run("svg", func(t *testing.T) {
		svg := []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`)
		remote := remoteWith(map[string]node{"/drawing.svg": {name: "drawing.svg", content: svg, mode: 0o644, modTime: testTime}})
		preview, err := serviceFor(remote).ReadPreview(context.Background(), "edge", "/drawing.svg")
		if err != nil || preview.ContentType != "image/svg+xml" {
			t.Fatalf("ReadPreview() = %q, %v", preview.ContentType, err)
		}
	})

	tests := []struct {
		name     string
		contents []byte
		mode     fs.FileMode
		want     error
	}{
		// 名前が png でも、中身が png でなければ preview にはしない。
		{name: "html named as png", contents: []byte("<html><script>alert(1)</script>"), mode: 0o644, want: sftp.ErrPreviewType},
		{name: "xml that is not svg", contents: []byte(`<?xml version="1.0"?><feed></feed>`), mode: 0o644, want: sftp.ErrPreviewType},
		{name: "utf8 text", contents: []byte("一行目\n"), mode: 0o644, want: sftp.ErrPreviewType},
		// PDF は <iframe> でしか描けず、CSP を緩めることになるので preview しない。
		{name: "pdf", contents: []byte("%PDF-1.7\ntrailer"), mode: 0o644, want: sftp.ErrPreviewType},
		{name: "directory", contents: nil, mode: fs.ModeDir | 0o755, want: sftp.ErrNotRegularFile},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			remote := remoteWith(map[string]node{"/candidate.png": {
				name: "candidate.png", content: test.contents, mode: test.mode, modTime: testTime,
			}})
			if _, err := serviceFor(remote).ReadPreview(context.Background(), "edge", "/candidate.png"); !errors.Is(err, test.want) {
				t.Fatalf("ReadPreview() = %v, want %v", err, test.want)
			}
		})
	}

	t.Run("too large", func(t *testing.T) {
		oversized := append(append([]byte{}, png...), bytes.Repeat([]byte("d"), sftp.MaxPreviewFileBytes)...)
		remote := remoteWith(map[string]node{"/huge.png": {name: "huge.png", content: oversized, mode: 0o644, modTime: testTime}})
		if _, err := serviceFor(remote).ReadPreview(context.Background(), "edge", "/huge.png"); !errors.Is(err, sftp.ErrPreviewTooLarge) {
			t.Fatalf("ReadPreview() = %v, want %v", err, sftp.ErrPreviewTooLarge)
		}
	})
}

// readSizeRecordingRemote は、開いたファイルの Read が1回ごとに何バイトを頼んだかを記録する。SFTP では Read の
// 1回ごとにサーバの返事を待つので、Read の回数が往復の回数になる。
type readSizeRecordingRemote struct {
	*fakeRemote
	asked []int
}

type readSizeRecordingFile struct {
	io.ReadCloser
	asked *[]int
}

func (file readSizeRecordingFile) Read(contents []byte) (int, error) {
	*file.asked = append(*file.asked, len(contents))
	return file.ReadCloser.Read(contents)
}

func (remote *readSizeRecordingRemote) Open(candidate string) (io.ReadCloser, error) {
	opened, err := remote.fakeRemote.Open(candidate)
	if err != nil {
		return nil, err
	}
	return readSizeRecordingFile{ReadCloser: opened, asked: &remote.asked}, nil
}

func TestReadPreviewAsksForTheRestOfAPictureInOneRead(t *testing.T) {
	picture := append([]byte("\x89PNG\r\n\x1a\n"), bytes.Repeat([]byte("d"), 200<<10)...)
	remote := &readSizeRecordingRemote{fakeRemote: remoteWith(map[string]node{
		"/photo.png": {name: "photo.png", content: picture, mode: 0o644, modTime: testTime},
	})}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}

	preview, err := service.ReadPreview(context.Background(), "edge", "/photo.png")
	if err != nil || !bytes.Equal(preview.Contents, picture) {
		t.Fatalf("ReadPreview() = %d bytes, %v", len(preview.Contents), err)
	}
	// 型を見る最初のバイトのあと、残りを1回の Read で頼む。
	if len(remote.asked) < 2 || remote.asked[1] < len(picture)-remote.asked[0] {
		t.Fatalf("reads asked for %v bytes, want the rest of %d bytes in the second", remote.asked, len(picture))
	}
}

func TestReadTextAsksForAWholeFileInOneRead(t *testing.T) {
	contents := strings.Repeat("line of a log\n", 20<<10)
	remote := &readSizeRecordingRemote{fakeRemote: remoteWith(map[string]node{"/app.log": file("app.log", contents, 0o644)})}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}

	text, err := service.ReadText(context.Background(), "edge", "/app.log")
	if err != nil || text.Contents != contents {
		t.Fatalf("ReadText() = %d bytes, %v", len(text.Contents), err)
	}
	if len(remote.asked) == 0 || remote.asked[0] < len(contents) {
		t.Fatalf("reads asked for %v bytes, want all %d bytes in the first", remote.asked, len(contents))
	}
}

// /proc のファイルは、大きさ0と言っても読める行がある。
func TestReadTextReadsAFileThatSaysItIsEmpty(t *testing.T) {
	remote := &sizeReportingRemote{fakeRemote: remoteWith(map[string]node{"/cpuinfo": file("cpuinfo", "processor\t: 0\n", 0o444)}), size: 0}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}

	text, err := service.ReadText(context.Background(), "edge", "/cpuinfo")
	if err != nil || text.Contents != "processor\t: 0\n" {
		t.Fatalf("ReadText() = %q, %v", text.Contents, err)
	}
}

func TestSearchMatchesNamesBelowARootWithoutFollowingSymlinks(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/srv":                    directory("srv"),
		"/srv/app":                directory("app"),
		"/srv/app/report.log":     file("report.log", "one", 0o644),
		"/srv/app/notes.txt":      file("notes.txt", "two", 0o644),
		"/srv/app/logs":           directory("logs"),
		"/srv/app/logs/other.log": file("other.log", "three", 0o644),
		"/srv/elsewhere.log":      file("elsewhere.log", "four", 0o644),
		"/outside.log":            file("outside.log", "five", 0o644),
	})
	service := serviceFor(remote)

	found, err := service.Search(context.Background(), sftp.SearchOptions{Alias: "edge", Path: "/srv", Query: "LOG"})
	if err != nil {
		t.Fatalf("Search() = %v", err)
	}
	if found.Path != "/srv" || found.Query != "LOG" || found.Truncated {
		t.Fatalf("result = %+v", found)
	}
	paths := make([]string, 0, len(found.Entries))
	for _, entry := range found.Entries {
		paths = append(paths, entry.Path)
	}
	sort.Strings(paths)
	// 大文字小文字は問わず、rootの外へは出ず、ディレクトリ自身も一致する。
	want := []string{"/srv/app/logs", "/srv/app/logs/other.log", "/srv/app/report.log", "/srv/elsewhere.log"}
	if !slices.Equal(paths, want) {
		t.Fatalf("paths = %v, want %v", paths, want)
	}

	for _, query := range []string{"", "   ", strings.Repeat("x", sftp.MaxSearchQueryBytes+1)} {
		if _, err := service.Search(context.Background(), sftp.SearchOptions{Alias: "edge", Path: "/srv", Query: query}); !errors.Is(err, sftp.ErrInvalidQuery) {
			t.Fatalf("Search(%q) = %v, want %v", query, err, sftp.ErrInvalidQuery)
		}
	}
	if _, err := service.Search(context.Background(), sftp.SearchOptions{Alias: "edge", Path: "relative", Query: "log"}); !errors.Is(err, sftp.ErrInvalidPath) {
		t.Fatalf("Search(relative) = %v, want %v", err, sftp.ErrInvalidPath)
	}
}

func TestDirectoryStatsTotalsRegularFilesWithoutFollowingSymlinks(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/srv":             directory("srv"),
		"/srv/a.txt":       file("a.txt", "alpha", 0o640),
		"/srv/cache":       directory("cache"),
		"/srv/cache/b.bin": file("b.bin", "1234567", 0o600),
		"/srv/link":        {name: "link", content: []byte("/elsewhere"), mode: fs.ModeSymlink | 0o777, modTime: testTime},
	})
	stats, err := serviceFor(remote).DirectoryStats(t.Context(), "edge", "/srv")
	if err != nil {
		t.Fatalf("DirectoryStats() = %v", err)
	}
	if stats.Path != "/srv" || stats.Bytes != 12 || stats.Files != 2 || stats.Directories != 2 || stats.Truncated {
		t.Fatalf("DirectoryStats() = %#v", stats)
	}
}

func TestDirectoryStatsRejectsARegularFile(t *testing.T) {
	remote := remoteWith(map[string]node{"/srv.txt": file("srv.txt", "alpha", 0o640)})
	if _, err := serviceFor(remote).DirectoryStats(t.Context(), "edge", "/srv.txt"); !errors.Is(err, sftp.ErrNotDirectory) {
		t.Fatalf("DirectoryStats(file) = %v, want %v", err, sftp.ErrNotDirectory)
	}
}

func TestSaveTextRequiresCurrentContentRevisionAndAtomicallyReplaces(t *testing.T) {
	remote := remoteWith(map[string]node{"/config": file("config", "before\n", 0o640)})
	service := serviceFor(remote)
	opened, err := service.ReadText(context.Background(), "edge", "/config")
	if err != nil {
		t.Fatalf("ReadText() = %v", err)
	}

	remote.nodes["/config"] = file("config", "changed elsewhere\n", 0o640)
	remote.nodes["/config"] = withTime(remote.nodes["/config"], testTime.Add(time.Minute))
	if _, err := service.SaveText(context.Background(), "edge", "/config", "mine\n", opened.Revision); !errors.Is(err, sftp.ErrConflict) {
		t.Fatalf("SaveText(stale) = %v, want ErrConflict", err)
	}
	if got := string(remote.nodes["/config"].content); got != "changed elsewhere\n" {
		t.Fatalf("stale save changed contents to %q", got)
	}

	current, err := service.ReadText(context.Background(), "edge", "/config")
	if err != nil {
		t.Fatalf("ReadText(current) = %v", err)
	}
	saved, err := service.SaveText(context.Background(), "edge", "/config", "saved\r\n", current.Revision)
	if err != nil {
		t.Fatalf("SaveText() = %v", err)
	}
	if saved.Contents != "saved\r\n" || remote.nodes["/config"].mode.Perm() != 0o640 {
		t.Fatalf("saved = %#v, node = %#v", saved, remote.nodes["/config"])
	}
	if len(remote.replacements) != 1 || remote.replacements[0] != [2]string{"/.upload.sshc.tmp", "/config"} {
		t.Fatalf("replacements = %v", remote.replacements)
	}
	if _, ok := remote.nodes["/.upload.sshc.tmp"]; ok {
		t.Fatal("temporary file remained")
	}
}

func TestDownloadMkdirRenameAndDelete(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/home":       directory("home"),
		"/home/a":     file("a", "contents", 0o600),
		"/home/taken": file("taken", "x", 0o600),
	})
	service := serviceFor(remote)
	var downloaded bytes.Buffer
	prepared, err := service.PrepareDownloadForTest(context.Background(), "edge", "/home/a")
	if err != nil {
		t.Fatalf("PrepareDownload() = %v", err)
	}
	defer prepared.Close()
	written, err := prepared.WriteFrom(context.Background(), 0, &downloaded)
	if err != nil {
		t.Fatalf("Download() = %v", err)
	}
	if downloaded.String() != "contents" || written != 8 {
		t.Fatalf("download = %q, written = %d", downloaded.String(), written)
	}
	if _, err := service.Mkdir(context.Background(), "edge", "/home/new"); err != nil {
		t.Fatalf("Mkdir() = %v", err)
	}
	if _, err := service.Rename(context.Background(), "edge", "/home/a", "/home/taken"); !errors.Is(err, sftp.ErrAlreadyExists) {
		t.Fatalf("Rename(existing) = %v, want ErrAlreadyExists", err)
	}
	if _, err := service.Rename(context.Background(), "edge", "/home/a", "/home/b"); err != nil {
		t.Fatalf("Rename() = %v", err)
	}
	if err := service.DeleteTreeForTest(context.Background(), "edge", "/home/b"); err != nil {
		t.Fatalf("Delete(file) = %v", err)
	}
	if err := service.DeleteTreeForTest(context.Background(), "edge", "/home/new"); err != nil {
		t.Fatalf("Delete(directory) = %v", err)
	}
	if _, ok := remote.nodes["/home/b"]; ok {
		t.Fatal("renamed file remained after delete")
	}
}

func TestPrepareDownloadUsesPipelinedSFTPRead(t *testing.T) {
	contents := bytes.Repeat([]byte("data"), 2<<20)
	remote := &pipelinedReadRemote{fakeRemote: remoteWith(map[string]node{
		"/sample.bin": {name: "sample.bin", mode: 0o600, content: contents, modTime: testTime},
	})}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}
	prepared, err := service.PrepareDownloadForTest(t.Context(), "edge", "/sample.bin")
	if err != nil {
		t.Fatalf("PrepareDownload() = %v", err)
	}
	defer prepared.Close()
	if !remote.usedWriteTo {
		t.Fatal("SFTP WriterTo was bypassed; remote reads would be serialized")
	}
	var saved bytes.Buffer
	if _, err := prepared.WriteFrom(t.Context(), 0, &saved); err != nil {
		t.Fatalf("WriteFrom() = %v", err)
	}
	if !bytes.Equal(saved.Bytes(), contents) {
		t.Fatal("downloaded content differs from remote content")
	}
}

func TestPrepareDownloadPipelinedReadStaysWithinAdvertisedSize(t *testing.T) {
	reportedSize := int64(4)
	remote := &pipelinedReadRemote{
		fakeRemote: remoteWith(map[string]node{
			"/growing.bin": file("growing.bin", "more than four bytes", 0o600),
		}),
		reportedSize: &reportedSize,
	}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}
	if _, err := service.PrepareDownloadForTest(t.Context(), "edge", "/growing.bin"); !errors.Is(err, sftp.ErrConflict) {
		t.Fatalf("PrepareDownload(growing file) = %v, want ErrConflict", err)
	}
	if !remote.usedWriteTo {
		t.Fatal("SFTP WriterTo was bypassed")
	}
}

func TestPrepareDownloadRejectsFilesLargerThan512GiBBeforeReading(t *testing.T) {
	base := remoteWith(map[string]node{
		"/oversized.bin": {name: "oversized.bin", mode: 0o600, modTime: testTime},
	})
	opened := false
	base.openHook = func(string) { opened = true }
	remote := &sizeReportingRemote{fakeRemote: base, size: (512 << 30) + 1}
	service := &sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
		return remote, nil
	}}

	if _, err := service.PrepareDownloadForTest(t.Context(), "edge", "/oversized.bin"); !errors.Is(err, sftp.ErrTransferTooLarge) {
		t.Fatalf("PrepareDownload(512 GiB + 1) = %v, want ErrTransferTooLarge", err)
	}
	if opened {
		t.Fatal("oversized file was opened before its size was rejected")
	}
}

func TestPrepareDownloadRevisionBindsTheExactServedContents(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/report.bin": {name: "report.bin", mode: 0o600, content: []byte("old-data"), modTime: testTime},
	})
	service := serviceFor(remote)

	first, err := service.PrepareDownloadForTest(t.Context(), "edge", "/report.bin")
	if err != nil {
		t.Fatalf("prepare first download: %v", err)
	}
	defer first.Close()

	// SFTP v3 metadata cannot distinguish this replacement: the size, mode and
	// second-resolution modification time are intentionally identical.
	remote.nodes["/report.bin"] = node{
		name: "report.bin", mode: 0o600, content: []byte("new-data"), modTime: testTime,
	}
	second, err := service.PrepareDownloadForTest(t.Context(), "edge", "/report.bin")
	if err != nil {
		t.Fatalf("prepare replacement download: %v", err)
	}
	defer second.Close()

	if first.Revision == second.Revision {
		t.Fatalf("content revisions matched for distinct bytes: %q", first.Revision)
	}
	var firstContents, secondContents bytes.Buffer
	if _, err := first.WriteFrom(t.Context(), 0, &firstContents); err != nil {
		t.Fatalf("read first prepared download: %v", err)
	}
	if _, err := second.WriteFrom(t.Context(), 0, &secondContents); err != nil {
		t.Fatalf("read replacement prepared download: %v", err)
	}
	if firstContents.String() != "old-data" || secondContents.String() != "new-data" {
		t.Fatalf("prepared contents = %q, %q", firstContents.String(), secondContents.String())
	}
}

func TestDownloadArchiveAndChmod(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/home":               directory("home"),
		"/home/project":       directory("project"),
		"/home/project/a":     file("a", "alpha", 0o640),
		"/home/project/link":  {name: "link", content: []byte("../escape"), mode: fs.ModeSymlink | 0o777, modTime: testTime},
		"/home/project/sub":   directory("sub"),
		"/home/project/sub/b": file("b", "beta", 0o600),
	})
	service := serviceFor(remote)
	var contents bytes.Buffer
	transfer, err := service.DownloadArchive(context.Background(), "edge", "/home/project", &contents)
	if err != nil {
		t.Fatalf("DownloadArchive() = %v", err)
	}
	if transfer.Bytes != 18 {
		t.Fatalf("archive bytes = %d, want 18", transfer.Bytes)
	}
	reader, err := zip.NewReader(bytes.NewReader(contents.Bytes()), int64(contents.Len()))
	if err != nil {
		t.Fatalf("zip.NewReader() = %v", err)
	}
	var names []string
	for _, entry := range reader.File {
		names = append(names, entry.Name)
	}
	if got := strings.Join(names, ","); got != "project/,project/a,project/link,project/sub/,project/sub/b" {
		t.Fatalf("archive entries = %q", got)
	}
	link := reader.File[2]
	if link.Mode()&fs.ModeSymlink != 0 || !link.Mode().IsRegular() {
		t.Fatalf("archived link mode = %v", link.Mode())
	}
	opened, err := link.Open()
	if err != nil {
		t.Fatal(err)
	}
	target, err := io.ReadAll(opened)
	_ = opened.Close()
	if err != nil || string(target) != "../escape" {
		t.Fatalf("archived link = %q, %v", target, err)
	}

	before, err := service.Stat(context.Background(), "edge", "/home/project/a")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.Chmod(context.Background(), "edge", "/home/project/a", 0o600, "stale"); !errors.Is(err, sftp.ErrConflict) {
		t.Fatalf("Chmod(stale) = %v, want conflict", err)
	}
	changed, err := service.Chmod(context.Background(), "edge", "/home/project/a", 0o600, before.Revision)
	if err != nil {
		t.Fatalf("Chmod() = %v", err)
	}
	if changed.Mode.Perm() != 0o600 {
		t.Fatalf("mode = %o", changed.Mode.Perm())
	}
}

func TestChmodRecursiveChangesFilesAndDirectoriesButSkipsSymlinks(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/project":       directory("project"),
		"/project/a":     file("a", "alpha", 0o640),
		"/project/sub":   directory("sub"),
		"/project/sub/b": file("b", "beta", 0o600),
		"/project/link":  {name: "link", content: []byte("sub"), mode: fs.ModeSymlink | 0o777, modTime: testTime},
	})
	service := serviceFor(remote)
	root, err := service.Stat(t.Context(), "edge", "/project")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.ChmodRecursive(t.Context(), "edge", "/project", 0o700, root.Revision); err != nil {
		t.Fatalf("ChmodRecursive() = %v", err)
	}
	for _, candidate := range []string{"/project", "/project/a", "/project/sub", "/project/sub/b"} {
		if got := remote.nodes[candidate].Mode().Perm(); got != 0o700 {
			t.Fatalf("mode(%s) = %o, want 700", candidate, got)
		}
	}
	if got := remote.nodes["/project/link"].Mode().Perm(); got != 0o777 {
		t.Fatalf("symlink mode = %o, want 777", got)
	}
}

func TestDownloadArchiveSkipsUnpublishedUploadParts(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/project":         directory("project"),
		"/project/visible": file("visible", "ok", 0o600),
		"/project/.secret.sshc-upload-transfer_hidden1.part": file(".secret.sshc-upload-transfer_hidden1.part", "partial-secret", 0o600),
	})
	var contents bytes.Buffer
	if _, err := serviceFor(remote).DownloadArchive(t.Context(), "edge", "/project", &contents); err != nil {
		t.Fatal(err)
	}
	reader, err := zip.NewReader(bytes.NewReader(contents.Bytes()), int64(contents.Len()))
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range reader.File {
		if strings.Contains(entry.Name, "sshc-upload") {
			t.Fatalf("partial upload leaked as %q", entry.Name)
		}
	}
}

func TestDownloadArchiveWritesOnlyThePermissionBitsOfARemoteFile(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/project":      directory("project"),
		"/project/tool": file("tool", "x", fs.ModeSetuid|fs.ModeSetgid|fs.ModeSticky|0o755),
	})
	var contents bytes.Buffer
	if _, err := serviceFor(remote).DownloadArchive(t.Context(), "edge", "/project", &contents); err != nil {
		t.Fatal(err)
	}
	reader, err := zip.NewReader(bytes.NewReader(contents.Bytes()), int64(contents.Len()))
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range reader.File {
		if entry.Name != "project/tool" {
			continue
		}
		if got := entry.Mode(); got != 0o755 {
			t.Fatalf("archived mode = %v, want %v", got, fs.FileMode(0o755))
		}
		if unixMode := entry.ExternalAttrs >> 16; unixMode&0o7000 != 0 {
			t.Fatalf("archived unix mode = %o keeps setuid, setgid or sticky", unixMode)
		}
		return
	}
	t.Fatalf("archive has no project/tool: %v", reader.File)
}

// openSSHMkdirRemote は、もうある名前への mkdir を、OpenSSH の sftp-server と同じ形で断る。返るのは理由を
// 言わない汎用の失敗（SSH_FX_FAILURE）で、fs.ErrExist には当たらない。
type openSSHMkdirRemote struct{ *fakeRemote }

func (r openSSHMkdirRemote) Mkdir(candidate string) error {
	err := r.fakeRemote.Mkdir(candidate)
	if errors.Is(err, fs.ErrExist) {
		return errors.New("sftp: failure")
	}
	return err
}

func TestMkdirRefusesANameThatIsAlreadyTaken(t *testing.T) {
	remote := openSSHMkdirRemote{remoteWith(map[string]node{
		"/project": directory("project"),
		"/notes":   file("notes", "x", 0o600),
		"/current": file("current", "project", fs.ModeSymlink|0o777),
	})}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}
	for _, taken := range []string{"/project", "/notes", "/current"} {
		if entry, err := service.Mkdir(t.Context(), "edge", taken); !errors.Is(err, sftp.ErrAlreadyExists) {
			t.Errorf("Mkdir(%s) = %+v, %v, want ErrAlreadyExists", taken, entry, err)
		}
	}
}

func TestCreateEmptyFileNeverReplacesAnExistingPath(t *testing.T) {
	remote := remoteWith(map[string]node{"/existing.txt": file("existing.txt", "keep", 0o600)})
	service := serviceFor(remote)

	created, err := service.CreateEmptyFile(t.Context(), "edge", "/empty.txt")
	if err != nil {
		t.Fatal(err)
	}
	if created.Type != sftp.EntryFile || created.Size != 0 || len(remote.nodes["/empty.txt"].content) != 0 {
		t.Fatalf("created = %+v, node = %+v", created, remote.nodes["/empty.txt"])
	}
	if _, err := service.CreateEmptyFile(t.Context(), "edge", "/existing.txt"); !errors.Is(err, sftp.ErrAlreadyExists) {
		t.Fatalf("existing file = %v, want ErrAlreadyExists", err)
	}
	if got := string(remote.nodes["/existing.txt"].content); got != "keep" {
		t.Fatalf("existing contents = %q", got)
	}
}

// openSSHCreateRemote は、もうある名前への O_EXCL の作成を、OpenSSH の sftp-server と同じ形で断る。返るのは
// 理由を言わない汎用の失敗（SSH_FX_FAILURE）で、fs.ErrExist には当たらない。
type openSSHCreateRemote struct{ *fakeRemote }

var errUnexplainedFailure = errors.New("sftp: failure")

func (r openSSHCreateRemote) OpenFile(candidate string, flags int) (sftp.WriteSeekCloser, error) {
	opened, err := r.fakeRemote.OpenFile(candidate, flags)
	if errors.Is(err, fs.ErrExist) {
		return nil, errUnexplainedFailure
	}
	return opened, err
}

func TestCreateEmptyFileSaysTheNameIsTakenWhenTheServerGivesNoReason(t *testing.T) {
	remote := openSSHCreateRemote{remoteWith(map[string]node{
		"/notes":    file("notes", "keep", 0o600),
		"/project":  directory("project"),
		"/dangling": file("dangling", "nowhere", fs.ModeSymlink|0o777),
	})}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}
	for _, taken := range []string{"/notes", "/project", "/dangling"} {
		if entry, err := service.CreateEmptyFile(t.Context(), "edge", taken); !errors.Is(err, sftp.ErrAlreadyExists) {
			t.Errorf("CreateEmptyFile(%s) = %+v, %v, want ErrAlreadyExists", taken, entry, err)
		}
	}
	if got := string(remote.nodes["/notes"].content); got != "keep" {
		t.Fatalf("existing contents = %q", got)
	}
}

// refusingCreateRemote は、名前が空いていても作成を断る。書き込めないフォルダや、空きの無いディスクにあたる。
type refusingCreateRemote struct{ *fakeRemote }

func (refusingCreateRemote) OpenFile(string, int) (sftp.WriteSeekCloser, error) {
	return nil, errUnexplainedFailure
}

func TestCreateEmptyFileKeepsTheServersFailureWhenTheNameIsFree(t *testing.T) {
	remote := refusingCreateRemote{remoteWith(nil)}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}
	if _, err := service.CreateEmptyFile(t.Context(), "edge", "/empty.txt"); !errors.Is(err, errUnexplainedFailure) || errors.Is(err, sftp.ErrAlreadyExists) {
		t.Fatalf("refused creation = %v, want the server's failure", err)
	}
}

func TestDownloadArchiveRejectsARegularFileThatGrowsAfterListing(t *testing.T) {
	remote := remoteWith(map[string]node{
		"/project":   directory("project"),
		"/project/a": file("a", "a", 0o600),
	})
	remote.openHook = func(candidate string) {
		if candidate != "/project/a" {
			return
		}
		changed := remote.nodes[candidate]
		changed.content = []byte("expanded")
		remote.nodes[candidate] = changed
		remote.openHook = nil
	}
	var destination bytes.Buffer
	if _, err := serviceFor(remote).DownloadArchive(t.Context(), "edge", "/project", &destination); !errors.Is(err, sftp.ErrConflict) {
		t.Fatalf("growing archive entry = %v", err)
	}
}

func TestUnsafeInputsFailBeforeOpeningAConnection(t *testing.T) {
	opened := 0
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) {
		opened++
		return remoteWith(nil), nil
	}}
	tests := []struct {
		name string
		run  func() error
		want error
	}{
		{name: "relative list", run: func() error { _, err := service.ListDirectory(context.Background(), "edge", "tmp"); return err }, want: sftp.ErrInvalidPath},
		{name: "root delete", run: func() error { return service.DeleteTreeForTest(context.Background(), "edge", "/") }, want: sftp.ErrRootOperation},
		{name: "root mkdir", run: func() error { _, err := service.Mkdir(context.Background(), "edge", "/"); return err }, want: sftp.ErrRootOperation},
		{name: "root empty file", run: func() error { _, err := service.CreateEmptyFile(context.Background(), "edge", "/"); return err }, want: sftp.ErrRootOperation},
		{name: "empty alias", run: func() error { _, err := service.Stat(context.Background(), " ", "/"); return err }, want: sftp.ErrInvalidAlias},
		{name: "hostile alias", run: func() error { _, err := service.ListDirectory(context.Background(), "$(touch-pwned)", "/"); return err }, want: validate.ErrUnsafeAlias},
		{name: "missing revision", run: func() error { _, err := service.SaveText(context.Background(), "edge", "/file", "x", ""); return err }, want: sftp.ErrRevisionRequired},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if err := test.run(); !errors.Is(err, test.want) {
				t.Fatalf("error = %v, want %v", err, test.want)
			}
		})
	}
	if opened != 0 {
		t.Fatalf("opened = %d, want 0", opened)
	}
}

func TestInternalTransferPathsAreHiddenAndRejectedByPublicOperations(t *testing.T) {
	const uploadPart = "/.report.sshc-upload-transfer_12345678.part"
	const editorTemporary = "/.report.sshc-0123456789abcdef01234567.tmp"
	remote := remoteWith(map[string]node{
		"/report":       file("report", "published", 0o600),
		uploadPart:      file(path.Base(uploadPart), "partial", 0o600),
		editorTemporary: file(path.Base(editorTemporary), "staged", 0o600),
	})
	service := serviceFor(remote)
	listing, err := service.ListDirectory(t.Context(), "edge", "/")
	if err != nil {
		t.Fatal(err)
	}
	entries := listing.Entries
	if len(entries) != 1 || entries[0].Path != "/report" {
		t.Fatalf("public entries = %#v, want only /report", entries)
	}
	for _, internal := range []string{uploadPart, editorTemporary} {
		if _, err := service.Stat(t.Context(), "edge", internal); !errors.Is(err, sftp.ErrInvalidPath) {
			t.Errorf("Stat(%q) = %v, want ErrInvalidPath", internal, err)
		}
		if err := service.DeleteTreeForTest(t.Context(), "edge", internal); !errors.Is(err, sftp.ErrInvalidPath) {
			t.Errorf("Delete(%q) = %v, want ErrInvalidPath", internal, err)
		}
		if _, err := service.Rename(t.Context(), "edge", internal, "/published"); !errors.Is(err, sftp.ErrInvalidPath) {
			t.Errorf("Rename(%q) = %v, want ErrInvalidPath", internal, err)
		}
	}
}

type blockingReadRemote struct {
	*fakeRemote
	entered chan struct{}
	release chan struct{}
	once    sync.Once
}

func (remote *blockingReadRemote) Open(string) (io.ReadCloser, error) {
	remote.once.Do(func() { close(remote.entered) })
	return blockingReadCloser{release: remote.release}, nil
}

func (remote *blockingReadRemote) Close() error {
	select {
	case <-remote.release:
	default:
		close(remote.release)
	}
	return nil
}

type blockingReadCloser struct{ release <-chan struct{} }

func (reader blockingReadCloser) Read([]byte) (int, error) {
	<-reader.release
	return 0, fs.ErrClosed
}

func (blockingReadCloser) Close() error { return nil }

func TestRequestCancellationClosesABlockedRemoteRead(t *testing.T) {
	remote := &blockingReadRemote{
		fakeRemote: remoteWith(map[string]node{"/large.bin": file("large.bin", "x", 0o600)}),
		entered:    make(chan struct{}),
		release:    make(chan struct{}),
	}
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	go func() {
		_, err := service.PrepareDownloadForTest(ctx, "edge", "/large.bin")
		done <- err
	}()
	<-remote.entered
	cancel()
	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("PrepareDownload cancellation = %v, want context.Canceled", err)
		}
	case <-time.After(time.Second):
		t.Fatal("cancel did not close the blocked SFTP transport")
	}
}

func TestReplaceFailureKeepsDestinationAndRemovesTemporaryFile(t *testing.T) {
	remote := remoteWith(map[string]node{"/config": file("config", "before", 0o600)})
	service := serviceFor(remote)
	opened, err := service.ReadText(context.Background(), "edge", "/config")
	if err != nil {
		t.Fatalf("ReadText() = %v", err)
	}
	remote.replaceErr = errors.New("rename refused")
	if _, err := service.SaveText(context.Background(), "edge", "/config", "after", opened.Revision); err == nil || err.Error() != "rename refused" {
		t.Fatalf("SaveText() = %v", err)
	}
	if got := string(remote.nodes["/config"].content); got != "before" {
		t.Fatalf("destination = %q, want before", got)
	}
	if _, ok := remote.nodes["/.upload.sshc.tmp"]; ok {
		t.Fatal("temporary file remained")
	}
}

func TestSaveTextRechecksRevisionAfterStagingTheReplacement(t *testing.T) {
	remote := remoteWith(map[string]node{"/config": file("config", "before", 0o600)})
	service := serviceFor(remote)
	opened, err := service.ReadText(context.Background(), "edge", "/config")
	if err != nil {
		t.Fatalf("ReadText() = %v", err)
	}
	remote.createHook = func() {
		changed := file("config", "changed while staging", 0o600)
		changed.modTime = testTime.Add(time.Minute)
		remote.nodes["/config"] = changed
		remote.createHook = nil
	}
	if _, err := service.SaveText(context.Background(), "edge", "/config", "mine", opened.Revision); !errors.Is(err, sftp.ErrConflict) {
		t.Fatalf("SaveText() = %v, want ErrConflict", err)
	}
	if got := string(remote.nodes["/config"].content); got != "changed while staging" {
		t.Fatalf("destination = %q", got)
	}
	if _, ok := remote.nodes["/.upload.sshc.tmp"]; ok {
		t.Fatal("temporary file remained")
	}
}

func withTime(info node, modTime time.Time) node {
	info.modTime = modTime
	return info
}

func TestContentRevisionDependsOnlyOnTheContents(t *testing.T) {
	t.Parallel()
	remote := remoteWith(map[string]node{"/notes.txt": file("notes.txt", "same\n", 0o644)})
	service := sftp.Service{Open: func(context.Context, string) (sftp.Remote, error) { return remote, nil }}
	first, err := service.ReadText(context.Background(), "edge", "/notes.txt")
	if err != nil {
		t.Fatal(err)
	}
	// A touched file with identical contents is still the file the editor saw.
	// Download and upload derive the same revision from the bytes alone, so the
	// editor's revision must not depend on metadata either.
	remote.nodes["/notes.txt"] = withTime(remote.nodes["/notes.txt"], testTime.Add(time.Hour))
	second, err := service.ReadText(context.Background(), "edge", "/notes.txt")
	if err != nil {
		t.Fatal(err)
	}
	if first.Revision != second.Revision {
		t.Fatalf("revision changed with mtime only: %q != %q", first.Revision, second.Revision)
	}
	remote.nodes["/notes.txt"] = file("notes.txt", "different\n", 0o644)
	third, err := service.ReadText(context.Background(), "edge", "/notes.txt")
	if err != nil {
		t.Fatal(err)
	}
	if third.Revision == first.Revision {
		t.Fatal("revision did not change with the contents")
	}
}
