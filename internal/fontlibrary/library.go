package fontlibrary

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"sshc/internal/storage"
)

// Directory は、ダウンロードしたフォントを置く場所である。ワークスペース相対。どのマシンでも取得し直せるので、
// 同期には入れない（remotesync の neverTravels）。
const Directory = storage.StateDirectoryName + "/fonts"

const (
	// temporaryPrefix は、取得している途中のファイルの名前の先頭である。storage.IsTemporaryName が認める
	// ".sshc-" で始める。
	temporaryPrefix = ".sshc-font-"
	// stalledAfter は、取得元から1バイトも届かないときに諦めるまでの時間である。遅い回線でも届いているあいだは
	// 続けるよう、全体の時間には上限を置かない。
	stalledAfter = 30 * time.Second
)

var (
	// ErrUnknownFamily は、一覧に無いフォントを指した要求を報告する。
	ErrUnknownFamily = errors.New("there is no font by that name")
	// ErrUnknownFace は、一覧に無いか、まだダウンロードしていないファイルを指した要求を報告する。
	ErrUnknownFace = errors.New("there is no downloaded font file with that digest")
	// ErrUnreachable は、取得元からファイルを最後まで受け取れなかったことを報告する。
	ErrUnreachable = errors.New("the font could not be downloaded")
	// ErrMismatch は、届いたファイルが、固定した大きさか SHA-256 と違うことを報告する。
	ErrMismatch = errors.New("the downloaded font is not the file this application expects")
	errStalled  = errors.New("the font download stalled")
	errClosed   = errors.New("the font library is closed")
)

// Status は、フォントが今このマシンにあるかである。
type Status string

const (
	StatusAbsent      Status = "absent"
	StatusDownloading Status = "downloading"
	StatusFailed      Status = "failed"
	StatusDownloaded  Status = "downloaded"
)

// FamilyState は、フォント1つと、その今の状態である。
type FamilyState struct {
	Family
	Status Status
	// ReceivedBytes は、取得している途中に受け取った大きさである。
	ReceivedBytes int64
	// Failure は、最後の取得が失敗した理由である。StatusFailed のときだけ持つ。
	Failure error
}

// Options は、Library の組み立てに要るものである。
type Options struct {
	Workspace *storage.Workspace
	// Source と Families と Client は、テストが外へ通信しないように差し替える。空なら本番の値を使う。
	Source   string
	Families []Family
	Client   *http.Client
}

// Library は、フォントの取得と保管をする。取得は Download が呼ばれたときにだけ始める。
type Library struct {
	workspace *storage.Workspace
	source    string
	families  []Family
	client    *http.Client
	lifetime  context.Context
	stop      context.CancelFunc

	mutex sync.Mutex
	// downloads は、進んでいる取得と、失敗した最後の取得である。成功した取得は消す。
	downloads map[string]*download
	running   sync.WaitGroup
}

type download struct {
	received atomic.Int64
	cancel   context.CancelFunc
	done     chan struct{}
	// failure は、done が閉じたあとにだけ読む。
	failure error
}

func (d *download) finished() bool {
	select {
	case <-d.done:
		return true
	default:
		return false
	}
}

// New は、Library を作る。通信はしない。
func New(options Options) *Library {
	lifetime, stop := context.WithCancel(context.Background())
	library := &Library{
		workspace: options.Workspace,
		source:    options.Source,
		families:  options.Families,
		client:    options.Client,
		lifetime:  lifetime,
		stop:      stop,
		downloads: map[string]*download{},
	}
	if library.source == "" {
		library.source = Source
	}
	if library.families == nil {
		library.families = Catalogue()
	}
	if library.client == nil {
		library.client = http.DefaultClient
	}
	return library
}

// Close は、進んでいる取得を止め、終わるのを待つ。
func (l *Library) Close() {
	l.mutex.Lock()
	l.stop()
	l.mutex.Unlock()
	l.running.Wait()
}

// RemoveLeftoverDownloads は、取得している途中に sshc エンジンが落ちて残った一時ファイルを消す。取得を始める前
// （sshc エンジンの起動時）にだけ呼ぶ。
func (l *Library) RemoveLeftoverDownloads() error {
	return storage.RemoveLeftoverStagedFiles(l.workspace.FileSystem(), l.root(), temporaryPrefix)
}

// Families は、一覧のフォントと、それぞれの今の状態を返す。
func (l *Library) Families() []FamilyState {
	l.mutex.Lock()
	defer l.mutex.Unlock()
	states := make([]FamilyState, 0, len(l.families))
	for _, family := range l.families {
		states = append(states, l.stateOf(family))
	}
	return states
}

func (l *Library) stateOf(family Family) FamilyState {
	current := l.downloads[family.Name]
	switch {
	case current != nil && !current.finished():
		return FamilyState{Family: family, Status: StatusDownloading, ReceivedBytes: current.received.Load()}
	case l.hasEveryFace(family):
		return FamilyState{Family: family, Status: StatusDownloaded}
	case current != nil && current.failure != nil:
		return FamilyState{Family: family, Status: StatusFailed, Failure: current.failure}
	default:
		return FamilyState{Family: family, Status: StatusAbsent}
	}
}

// Download は、フォントの取得を始め、終わるのを待たずに返る。もう取得しているか、もうあるときは何もしない。
func (l *Library) Download(name string) error {
	family, err := l.family(name)
	if err != nil {
		return err
	}
	l.mutex.Lock()
	defer l.mutex.Unlock()
	if l.lifetime.Err() != nil {
		return errClosed
	}
	if current := l.downloads[name]; current != nil && !current.finished() {
		return nil
	}
	if l.hasEveryFace(family) {
		return nil
	}
	ctx, cancel := context.WithCancel(l.lifetime)
	started := &download{cancel: cancel, done: make(chan struct{})}
	l.downloads[name] = started
	l.running.Add(1)
	go func() {
		defer l.running.Done()
		defer cancel()
		defer close(started.done)
		started.failure = l.fetchFamily(ctx, family, &started.received)
	}()
	return nil
}

// Remove は、フォントのファイルを消す。取得している途中なら、止めてから消す。
func (l *Library) Remove(name string) error {
	family, err := l.family(name)
	if err != nil {
		return err
	}
	l.mutex.Lock()
	defer l.mutex.Unlock()
	if current := l.downloads[name]; current != nil {
		current.cancel()
		// 取得の側は mutex を取らないので、持ったまま待てる。待つあいだに次の取得が始まることもない。
		<-current.done
		delete(l.downloads, name)
	}
	var failures []error
	for _, face := range family.Faces {
		if !l.hasFace(face) {
			continue
		}
		failures = append(failures, l.workspace.FileSystem().Remove(l.facePath(face)))
	}
	return errors.Join(failures...)
}

// FaceContents は、ダウンロードしたファイルの中身を、SHA-256 で指して返す。
func (l *Library) FaceContents(digest string) ([]byte, error) {
	for _, family := range l.families {
		for _, face := range family.Faces {
			if face.SHA256 == digest && l.hasFace(face) {
				return storage.ReadFileLimited(l.workspace.FileSystem(), l.facePath(face), face.Bytes)
			}
		}
	}
	return nil, ErrUnknownFace
}

func (l *Library) family(name string) (Family, error) {
	for _, family := range l.families {
		if family.Name == name {
			return family, nil
		}
	}
	return Family{}, ErrUnknownFamily
}

func (l *Library) root() string {
	return filepath.Join(l.workspace.Root(), filepath.FromSlash(Directory))
}

// facePath は、ファイルの置き場所である。名前を中身の SHA-256 にするので、一覧のフォントを新しくしても、古い
// ファイルを新しいものと取り違えない。
func (l *Library) facePath(face Face) string {
	return filepath.Join(l.root(), face.SHA256+".ttf")
}

func (l *Library) hasFace(face Face) bool {
	info, err := l.workspace.FileSystem().Lstat(l.facePath(face))
	return err == nil && info.Mode().IsRegular() && info.Size() == face.Bytes
}

func (l *Library) hasEveryFace(family Family) bool {
	for _, face := range family.Faces {
		if !l.hasFace(face) {
			return false
		}
	}
	return true
}

func (l *Library) fetchFamily(ctx context.Context, family Family, received *atomic.Int64) error {
	if err := l.workspace.EnsureDirectory(l.root()); err != nil {
		return err
	}
	for _, face := range family.Faces {
		// 前の取得が途中で失敗していれば、届いていたファイルはそのまま使う。
		if l.hasFace(face) {
			received.Add(face.Bytes)
			continue
		}
		if err := l.fetchFace(ctx, face, received); err != nil {
			return err
		}
	}
	return nil
}

// fetchFace は、ファイルを1つ取得し、固定した大きさと SHA-256 に一致したときだけ置く。
func (l *Library) fetchFace(ctx context.Context, face Face, received *atomic.Int64) error {
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	stalled := time.AfterFunc(stalledAfter, func() { cancel(errStalled) })
	defer stalled.Stop()

	response, err := l.request(ctx, face)
	if err != nil {
		return fmt.Errorf("%w: %w", ErrUnreachable, err)
	}
	defer response.Body.Close()
	digest := sha256.New()
	arriving := &arrivalReader{source: response.Body, arrived: func(count int) {
		stalled.Reset(stalledAfter)
		received.Add(int64(count))
	}}
	staged, err := l.workspace.FileSystem().StageFile(storage.StageRequest{
		Directory:  l.root(),
		Prefix:     temporaryPrefix,
		Permission: storage.FilePermission,
		Source:     io.TeeReader(arriving, digest),
		Maximum:    face.Bytes,
	})
	switch {
	case errors.Is(err, storage.ErrFileTooLarge):
		return ErrMismatch
	case errors.Is(err, storage.ErrSourceUnreadable):
		return fmt.Errorf("%w: %w", ErrUnreachable, err)
	case err != nil:
		return err
	}
	defer staged.Discard()
	if staged.Size() != face.Bytes || hex.EncodeToString(digest.Sum(nil)) != face.SHA256 {
		return ErrMismatch
	}
	target, err := l.workspace.ResolveForWrite(l.facePath(face))
	if err != nil {
		return err
	}
	return staged.Publish(target)
}

func (l *Library) request(ctx context.Context, face Face) (*http.Response, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, l.source+escapedPath(face.Path), nil)
	if err != nil {
		return nil, err
	}
	response, err := l.client.Do(request)
	if err != nil {
		return nil, err
	}
	if response.StatusCode != http.StatusOK {
		_ = response.Body.Close()
		return nil, fmt.Errorf("the font source answered %d", response.StatusCode)
	}
	return response, nil
}

// escapedPath は、"[wght]" を含むファイルの名前を URL に書ける形にする。
func escapedPath(path string) string {
	segments := strings.Split(path, "/")
	for index, segment := range segments {
		segments[index] = url.PathEscape(segment)
	}
	return strings.Join(segments, "/")
}

// arrivalReader は、読むたびに、届いた大きさを arrived に知らせる。
type arrivalReader struct {
	source  io.Reader
	arrived func(count int)
}

func (r *arrivalReader) Read(buffer []byte) (int, error) {
	count, err := r.source.Read(buffer)
	if count > 0 {
		r.arrived(count)
	}
	return count, err
}
