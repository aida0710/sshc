package remoteengine

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"slices"
	"sync"

	"sshc/internal/storage"
	"sshc/internal/validate"
)

const (
	storeSchemaVersion = 1
	// PathRelative は、接続先のエンジンについて覚えておくファイルである。実行先に足した
	// エンジンの一覧と、接続先ごとに「別タブで開く」中継が待ち受けたポートを持つ。
	// ブラウザの保存（設定、途中のダウンロード）はポートごとに分かれるので、開くたびに
	// ポートが変わると、それが毎回空に戻る。実行先ごとに、このマシンの画面が読むプリセットも持つ。
	// リモートセッションを選んでいる間に、このマシンの画面へ出すもの（SessionIndicators）も持つ。
	// このマシンだけのものなので、同期では運ばない。
	PathRelative       = "sshc/remote-engines.json"
	storeTemporaryName = ".remote-engines-"
)

// リモートセッションを選んでいる間、このマシンの画面に出すもの。画面の枠と上の端のラベル、ラベルだけ、何も出さない、
// のどれかである。
const (
	SessionIndicatorFrame = "frame"
	SessionIndicatorLabel = "label"
	SessionIndicatorNone  = "none"
)

// SessionIndicators は、選べるリモートセッションの表示である。
var SessionIndicators = []string{SessionIndicatorFrame, SessionIndicatorLabel, SessionIndicatorNone}

// ErrInvalidStore は、覚えておくファイルが読めない形であることを表す。
var ErrInvalidStore = errors.New("the saved remote engines are invalid")

type storeDocument struct {
	SchemaVersion int `json:"schemaVersion"`
	// Engines は、実行先に足したエンジンの alias を、足した順に並べる。
	Engines []string       `json:"engines"`
	Ports   map[string]int `json:"ports"`
	// ScreenPresets は、実行先の alias から、その実行先でこのマシンの画面が読む、このマシンのプリセットの ID を引く。
	ScreenPresets map[string]string `json:"screenPresets,omitempty"`
	// SessionIndicator は、リモートセッションを選んでいる間に画面へ出すもの。空は SessionIndicatorFrame。
	SessionIndicator string `json:"sessionIndicator,omitempty"`
	// ConversationBackgroundHidden は、Claude Code のチャットにターミナルの背景の画像を出さないと選んだか。
	// 選んでいなければ出す。
	ConversationBackgroundHidden bool `json:"conversationBackgroundHidden,omitempty"`
}

// Store は、実行先に足したエンジンと、接続先の alias ごとに中継が待ち受けたこのマシンの
// ポートを覚える。
type Store struct {
	workspace *storage.Workspace
	mutex     sync.Mutex
}

func NewStore(workspace *storage.Workspace) *Store {
	return &Store{workspace: workspace}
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

// Engines は、実行先に足したエンジンの alias を、足した順に返す。
func (s *Store) Engines() ([]string, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return nil, err
	}
	return stored.Engines, nil
}

// AddEngine は、実行先にエンジンを足す。足してあれば何もしない。
func (s *Store) AddEngine(alias string) error {
	if err := validate.Alias(alias); err != nil {
		return ErrInvalidStore
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	if slices.Contains(stored.Engines, alias) {
		return nil
	}
	stored.Engines = append(stored.Engines, alias)
	return s.write(stored)
}

// ScreenPresets は、実行先の alias から、その実行先で画面が読むプリセットの ID を引く。選んでいない実行先は無い。
func (s *Store) ScreenPresets() (map[string]string, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return nil, err
	}
	return stored.ScreenPresets, nil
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

// SessionIndicator は、リモートセッションを選んでいる間に、このマシンの画面へ出すものを返す。選んでいなければ
// SessionIndicatorFrame。
func (s *Store) SessionIndicator() (string, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return "", err
	}
	if stored.SessionIndicator == "" {
		return SessionIndicatorFrame, nil
	}
	return stored.SessionIndicator, nil
}

// ChooseSessionIndicator は、リモートセッションを選んでいる間に画面へ出すものを indicator にする。
func (s *Store) ChooseSessionIndicator(indicator string) error {
	if !slices.Contains(SessionIndicators, indicator) {
		return ErrInvalidStore
	}
	// 既定の値は書かず、選んでいないファイルと同じ形にする。
	if indicator == SessionIndicatorFrame {
		indicator = ""
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	if stored.SessionIndicator == indicator {
		return nil
	}
	stored.SessionIndicator = indicator
	return s.write(stored)
}

// ShowsConversationBackground は、このマシンの画面が、Claude Code のチャットにターミナルの背景の画像を出すかを
// 返す。選んでいなければ出す。
func (s *Store) ShowsConversationBackground() (bool, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return false, err
	}
	return !stored.ConversationBackgroundHidden, nil
}

// ShowConversationBackground は、Claude Code のチャットにターミナルの背景の画像を出すかを shown にする。
func (s *Store) ShowConversationBackground(shown bool) error {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	if stored.ConversationBackgroundHidden == !shown {
		return nil
	}
	stored.ConversationBackgroundHidden = !shown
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
	index := slices.Index(stored.Engines, alias)
	if index < 0 {
		return nil
	}
	stored.Engines = slices.Delete(stored.Engines, index, index+1)
	delete(stored.ScreenPresets, alias)
	return s.write(stored)
}

func (s *Store) load() (storeDocument, error) {
	empty := storeDocument{SchemaVersion: storeSchemaVersion, Engines: []string{}, Ports: map[string]int{}, ScreenPresets: map[string]string{}}
	contents, err := s.workspace.FileSystem().ReadFile(s.path())
	if errors.Is(err, fs.ErrNotExist) {
		return empty, nil
	}
	if err != nil {
		return storeDocument{}, err
	}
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
	if stored.SessionIndicator != "" && !slices.Contains(SessionIndicators, stored.SessionIndicator) {
		return storeDocument{}, ErrInvalidStore
	}
	empty.SessionIndicator = stored.SessionIndicator
	empty.ConversationBackgroundHidden = stored.ConversationBackgroundHidden
	return empty, nil
}

func (s *Store) write(stored storeDocument) error {
	if err := s.workspace.EnsureDirectory(s.workspace.StateDir()); err != nil {
		return err
	}
	contents, err := json.MarshalIndent(stored, "", "  ")
	if err != nil {
		return err
	}
	contents = append(contents, '\n')
	return storage.WriteAtomicFile(s.workspace.FileSystem(), s.path(), storeTemporaryName, storage.FilePermission, contents)
}

func validPort(port int) bool {
	return port >= 1 && port <= 65535
}
