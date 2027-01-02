package remoteengine

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path/filepath"
	"slices"
	"sync"

	"sshc/internal/randomid"
	"sshc/internal/storage"
	"sshc/internal/validate"
)

const (
	storeSchemaVersion = 1
	// PathRelative は、接続先のエンジンについて覚えておくファイルである。実行先に足した
	// エンジンの一覧と、接続先ごとに「別タブで開く」中継が待ち受けたポートを持つ。
	// ブラウザの保存（設定、途中のダウンロード）はポートごとに分かれるので、開くたびに
	// ポートが変わると、それが毎回空に戻る。実行先ごとに、このマシンの画面が読むプリセットも持つ。
	PathRelative       = "sshc/remote-engines.json"
	storeTemporaryName = ".remote-engines-"
)

// ErrInvalidStore は、覚えておくファイルが読めない形であることを表す。
var ErrInvalidStore = errors.New("the saved remote engines are invalid")

// errIDInUse は、足す実行先の ID を、一覧のほかの実行先が持っていることを表す。
var errIDInUse = errors.New("another remote engine uses this ID")

type storeDocument struct {
	SchemaVersion int `json:"schemaVersion"`
	// Engines は、実行先に足したエンジンの alias を、足した順に並べる。
	Engines []string `json:"engines"`
	// IDs は、実行先の alias から RunTarget.ID を引く。無い実行先の ID は、alias と同じである。
	IDs   map[string]string `json:"ids,omitempty"`
	Ports map[string]int    `json:"ports"`
	// ScreenPresets は、実行先の alias から、その実行先でこのマシンの画面が読む、このマシンのプリセットの ID を引く。
	ScreenPresets map[string]string `json:"screenPresets,omitempty"`
}

// RunTarget は、実行先に足したエンジン1つを指す。
type RunTarget struct {
	// ID は、足したときに付けて、外すまで変わらない。画面は接続名ではなくこれで実行先を指す。接続名は変えられ、前の
	// 接続名を別の接続先が使うこともあるので、接続名で指すと、それを知らない画面の要求が別のマシンへ届く。
	ID string
	// Alias は、今の接続名である。
	Alias string
}

// Engine は、実行先の一覧の1件である。
type Engine struct {
	RunTarget
	// ScreenPreset は、この実行先で画面が読む、このマシンのプリセットの ID である。選んでいなければ空。
	ScreenPreset string
}

// Store は、実行先に足したエンジンと、接続先の alias ごとに中継が待ち受けたこのマシンの
// ポートを覚える。
type Store struct {
	workspace *storage.Workspace
	// transactions は、中断した設定の変更が残っているかを確かめる。
	transactions *storage.Manager
	// newID は、alias の実行先に付ける ID を作る。試験だけが差し替える。
	newID func(alias string, inUse func(id string) bool) (string, error)
	mutex sync.Mutex
}

// StoreOptions は、Store が要るものである。
type StoreOptions struct {
	Workspace    *storage.Workspace
	Transactions *storage.Manager
	Random       io.Reader
}

func NewStore(options StoreOptions) *Store {
	return &Store{
		workspace: options.Workspace, transactions: options.Transactions,
		newID: func(_ string, inUse func(id string) bool) (string, error) {
			return randomid.UnusedID(options.Random, func(id string) (bool, error) { return inUse(id), nil })
		},
	}
}

func (s *Store) path() string {
	return filepath.Join(s.workspace.Root(), filepath.FromSlash(PathRelative))
}

// Port は、alias の中継が前に待ち受けたポートを返す。覚えていなければ false。
func (s *Store) Port(alias string) (int, bool, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return 0, false, err
	}
	port, found := stored.Ports[alias]
	return port, found, nil
}

// Remember は、alias の中継が待ち受けたポートを覚える。
func (s *Store) Remember(alias string, port int) error {
	if err := validate.Alias(alias); err != nil || !validPort(port) {
		return ErrInvalidStore
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	if stored.Ports[alias] == port {
		return nil
	}
	stored.Ports[alias] = port
	return s.write(stored)
}

// Engines は、実行先に足したエンジンを、足した順に返す。
func (s *Store) Engines() ([]Engine, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return nil, err
	}
	engines := make([]Engine, 0, len(stored.Engines))
	for _, alias := range stored.Engines {
		engines = append(engines, Engine{RunTarget: RunTarget{ID: stored.id(alias), Alias: alias}, ScreenPreset: stored.ScreenPresets[alias]})
	}
	return engines, nil
}

// RunTargetFor は、alias の実行先を返す。足してなければ、足すときに使う新しい ID を付ける。外した実行先の ID は
// 使い回さないので、外したことを知らない画面が、同じ接続名で足し直した別の接続先を指すことは無い。
func (s *Store) RunTargetFor(alias string) (RunTarget, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return RunTarget{}, err
	}
	if slices.Contains(stored.Engines, alias) {
		return RunTarget{ID: stored.id(alias), Alias: alias}, nil
	}
	id, err := s.newID(alias, stored.usesID)
	return RunTarget{ID: id, Alias: alias}, err
}

// AddEngine は、実行先に target を足す。同じ接続名のものを足してあれば何もしない。ほかの接続名が target の ID を使って
// いれば断る。1つの ID が2つの接続先を指すと、画面の要求がどちらに届くか決まらない。
func (s *Store) AddEngine(target RunTarget) error {
	if validate.Alias(target.Alias) != nil || validate.Alias(target.ID) != nil {
		return ErrInvalidStore
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	if slices.Contains(stored.Engines, target.Alias) {
		return nil
	}
	if stored.usesID(target.ID) {
		return errIDInUse
	}
	stored.Engines = append(stored.Engines, target.Alias)
	stored.setID(target.Alias, target.ID)
	return s.write(stored)
}

// ChooseScreenPreset は、alias の実行先で画面が読むプリセットを presetID にする。実行先に足していなければ
// ErrNotAdded を返す。プリセットがあるかは確かめない。消えたら、画面はこのマシンが使うプリセットを読む。
func (s *Store) ChooseScreenPreset(alias, presetID string) error {
	if !validate.PresetID(presetID) {
		return ErrInvalidStore
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	if !slices.Contains(stored.Engines, alias) {
		return ErrNotAdded
	}
	if stored.ScreenPresets[alias] == presetID {
		return nil
	}
	stored.ScreenPresets[alias] = presetID
	return s.write(stored)
}

// RemoveEngine は、実行先からエンジンを外す。中継のポートは残し、画面が読むプリセットは忘れる。
func (s *Store) RemoveEngine(alias string) error {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	if !stored.removeEngine(alias) {
		return nil
	}
	return s.write(stored)
}

// WithRename は、接続名 from で覚えているもの（一覧の位置、ID、画面のプリセット、中継のポート）を to へ移す変更を
// commit へ渡し、設定の中の接続名を変えるトランザクションに載せる。覚えているものが変わらなければ nil を渡す。commit が
// 返るまで錠を持ち、別の書き込みを間に挟ませない。
//
// 覚えているファイルが読めない形なら、移せるものが無いので nil を渡す。断ると、リモートセッションと関係なく、接続先の
// 名前を変えられなくなる。
func (s *Store) WithRename(from, to string, commit func(*storage.Change) (storage.Result, error)) (storage.Result, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	contents, err := s.workspace.FileSystem().ReadFile(s.path())
	if errors.Is(err, fs.ErrNotExist) {
		return commit(nil)
	}
	if err != nil {
		return storage.Result{}, err
	}
	stored, err := decodeStore(contents)
	if err != nil || !stored.rename(from, to) {
		return commit(nil)
	}
	renamed, err := encodeStore(stored)
	if err != nil {
		return storage.Result{}, err
	}
	return commit(&storage.Change{
		Path: s.path(), Contents: renamed,
		Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(contents)},
	})
}

// id は、alias の実行先の RunTarget.ID である。
func (d *storeDocument) id(alias string) string {
	if id, kept := d.IDs[alias]; kept {
		return id
	}
	return alias
}

// usesID は、一覧の実行先のどれかが id を ID に持つかを返す。
func (d *storeDocument) usesID(id string) bool {
	return slices.ContainsFunc(d.Engines, func(alias string) bool { return d.id(alias) == id })
}

func (d *storeDocument) setID(alias, id string) {
	delete(d.IDs, alias)
	if id != alias {
		d.IDs[alias] = id
	}
}

// removeEngine は、alias の実行先と、その ID と画面のプリセットを消し、あったかを返す。
func (d *storeDocument) removeEngine(alias string) bool {
	index := slices.Index(d.Engines, alias)
	if index < 0 {
		return false
	}
	d.Engines = slices.Delete(d.Engines, index, index+1)
	delete(d.IDs, alias)
	delete(d.ScreenPresets, alias)
	return true
}

// rename は、from で覚えているものを to へ移し、変わったかを返す。
//
// to の名前で残っていたものは、from に覚えているものが無くても捨てる。to は、名前を変えるまでどの接続先も使っていなかった
// 名前なので、残っているのは設定から消した接続先のものである。残すと、名前を変えた接続先の行が、消した接続先を指す。
func (d *storeDocument) rename(from, to string) bool {
	if from == to {
		return false
	}
	_, hadPort := d.Ports[to]
	delete(d.Ports, to)
	changed := d.removeEngine(to) || hadPort
	if port, kept := d.Ports[from]; kept {
		delete(d.Ports, from)
		d.Ports[to] = port
		changed = true
	}
	index := slices.Index(d.Engines, from)
	if index < 0 {
		return changed
	}
	id, presetID := d.id(from), d.ScreenPresets[from]
	delete(d.IDs, from)
	delete(d.ScreenPresets, from)
	d.Engines[index] = to
	d.setID(to, id)
	if presetID != "" {
		d.ScreenPresets[to] = presetID
	}
	return true
}

func (s *Store) load() (storeDocument, error) {
	contents, err := s.workspace.FileSystem().ReadFile(s.path())
	if errors.Is(err, fs.ErrNotExist) {
		return emptyStore(), nil
	}
	if err != nil {
		return storeDocument{}, err
	}
	return decodeStore(contents)
}

func emptyStore() storeDocument {
	return storeDocument{SchemaVersion: storeSchemaVersion, Engines: []string{}, IDs: map[string]string{}, Ports: map[string]int{}, ScreenPresets: map[string]string{}}
}

func decodeStore(contents []byte) (storeDocument, error) {
	empty := emptyStore()
	var stored storeDocument
	if err := json.Unmarshal(contents, &stored); err != nil {
		return storeDocument{}, fmt.Errorf("%w: %v", ErrInvalidStore, err)
	}
	if stored.SchemaVersion != storeSchemaVersion {
		return storeDocument{}, ErrInvalidStore
	}
	for alias, port := range stored.Ports {
		if validate.Alias(alias) != nil || !validPort(port) {
			return storeDocument{}, ErrInvalidStore
		}
		empty.Ports[alias] = port
	}
	for _, alias := range stored.Engines {
		if validate.Alias(alias) != nil || slices.Contains(empty.Engines, alias) {
			return storeDocument{}, ErrInvalidStore
		}
		empty.Engines = append(empty.Engines, alias)
	}
	for alias, presetID := range stored.ScreenPresets {
		if !slices.Contains(empty.Engines, alias) || !validate.PresetID(presetID) {
			return storeDocument{}, ErrInvalidStore
		}
		empty.ScreenPresets[alias] = presetID
	}
	empty.adoptIDs(stored.IDs)
	return empty, nil
}

// adoptIDs は、保存された ID のうち使えるものを、一覧の実行先に付ける。使えない ID があっても、一覧全体は断らない。断ると、
// ほかの実行先も使えず、画面から直すこともできない。
//
// ID として使えない値と、2つ以上の実行先が持つ値は、どれにも付けず、その実行先は ID の無い実行先と同じく接続名を ID とする。
// その接続名をほかの実行先が ID に持っていれば、一覧から外す。画面が残した ID がどの接続先のものかを決められないので、
// 別のマシンへ届くより、届かない方を選ぶ。外した接続先は、画面から足し直せる。
func (d *storeDocument) adoptIDs(saved map[string]string) {
	holders := map[string]int{}
	for _, alias := range d.Engines {
		holders[saved[alias]]++
	}
	for _, alias := range slices.Clone(d.Engines) {
		id := saved[alias]
		switch {
		case validate.Alias(id) == nil && holders[id] == 1:
			d.setID(alias, id)
		case holders[alias] > 0:
			d.removeEngine(alias)
		}
	}
}

// write は stored を書く。接続名の変更は、設定と同じトランザクションでこのファイルを書く（WithRename）。その書き込みが
// 中断して記録が残っているあいだは、書かずに storage.ErrPendingTransaction を返す。書くと、ファイルが記録の前とも後とも
// 合わなくなり、中断した変更を完了することも取り消すこともできなくなる。
func (s *Store) write(stored storeDocument) error {
	contents, err := encodeStore(stored)
	if err != nil {
		return err
	}
	return s.transactions.WithSnapshot(func() error {
		if err := s.workspace.EnsureDirectory(s.workspace.StateDir()); err != nil {
			return err
		}
		return storage.WriteAtomicFile(s.workspace.FileSystem(), s.path(), storeTemporaryName, storage.FilePermission, contents)
	})
}

func encodeStore(stored storeDocument) ([]byte, error) {
	contents, err := json.MarshalIndent(stored, "", "  ")
	if err != nil {
		return nil, err
	}
	return append(contents, '\n'), nil
}

func validPort(port int) bool {
	return port >= 1 && port <= 65535
}
