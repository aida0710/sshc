// Package browserauth は、このマシンで一度登録したブラウザを記録する。
//
// ブラウザへ渡した認証情報そのものは保存せず、ワークスペースにはハッシュだけを
// 残す。この状態はマシン固有であり、リモート同期の対象にはしない。
//
// 登録は固定 loopback origin に置く再利用可能な bearer なので、奪われた場合の
// 被害を時間と回数で区切る。recover のたびに token を差し替え（rotation）、
// 差し替え前のどの世代の token でも、猶予の後に提示されたら盗まれたものとみなして
// 登録ごと失効し、使われない登録は期限で消す。port が変わればすべて失効する。
package browserauth

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"path/filepath"
	"sync"
	"time"

	"sshc/internal/handoff"
	"sshc/internal/randomid"
	"sshc/internal/storage"
	"sshc/internal/strictjson"
)

const (
	SchemaVersion    = 3
	PathRelative     = "sshc/browser-registrations.json"
	MaxRegistrations = 16
	temporaryName    = ".browser-registrations-"

	// RegistrationLifetime は、最後に使われてから登録が生きる期間。ブックマークから
	// の復旧は日常的なので長めに取り、使わなくなったブラウザの登録だけを消す。
	RegistrationLifetime = 30 * 24 * time.Hour
	// rotationGrace は、差し替え前の token をまだ受け付ける時間。engine 起動直後に
	// 同じブラウザの複数 tab が同時に recover すると、後の tab は差し替え前の token を
	// 持ったまま来る。その tab にも同じ新 token を渡し、猶予を過ぎた提示だけを
	// 再利用（盗難）として扱う。
	rotationGrace = time.Minute
	// MaxRetiredTokens は、1 つの登録が覚えておく退役 token の世代数。盗んだ側が
	// 続けて recover しても、正規のブラウザが持つ古い token をこの世代数までは
	// 複製として検知できる。recover は engine の再起動とセッションの期限のたびに
	// 起きる程度（1 日に数回）なので、普通に使われる複製なら数週間分を覆う。
	// 上限を超えて差し替えた複製は検知できない。上限は、16 件の登録すべてが
	// 上限まで覚えても文書が数十 KB に収まるように決めた。
	MaxRetiredTokens = 64
)

var ErrInvalidDocument = errors.New("browser registrations document is invalid")

// registration は、登録済みブラウザ 1 つの状態である。token は保存せずハッシュだけを持つ。
type registration struct {
	Hash string `json:"hash"`
	// Retired は、rotation で退役した token のハッシュを古い順に並べたもの。どれかが
	// 猶予の後に提示されたら、この登録は盗まれている。盗んだ側が続けて recover して
	// も、正規のブラウザが持つ何世代か前の token をここで見つけられる。
	Retired    []string  `json:"retired,omitempty"`
	IssuedAt   time.Time `json:"issuedAt"`
	LastUsedAt time.Time `json:"lastUsedAt"`
}

type document struct {
	SchemaVersion int            `json:"schemaVersion"`
	Port          int            `json:"port,omitempty"`
	Registrations []registration `json:"registrations"`
}

// rotation は、退役した token を提示した同じブラウザの別 tab に、猶予のあいだだけ
// 同じ新 token を渡すためにメモリに置く。ディスクには書かない。
type rotation struct {
	token string
	until time.Time
}

// Store は、登録情報の検証と更新をひとつのengine内で直列化する。
type Store struct {
	workspace   *storage.Workspace
	random      io.Reader
	now         func() time.Time
	mutex       sync.Mutex
	rotations   map[string]rotation
	identifiers registrationIdentifiers
}

func NewStore(workspace *storage.Workspace, random io.Reader) *Store {
	return &Store{
		workspace: workspace, random: random, now: time.Now,
		rotations: map[string]rotation{}, identifiers: registrationIdentifiers{byHash: map[string]string{}},
	}
}

// Recovery は Recover の結果である。
type Recovery struct {
	// Token は差し替え後の登録 token。受け付けたときだけ入る。
	Token string
	// Registration は、受け付けた登録のこのプロセスの中だけの識別子。
	Registration string
	// Stolen は、複製を検知して消した登録の識別子。その登録から入った
	// セッションは、呼び出し側が失効させる。
	Stolen string
}

// Accepted は、提示された token で入り直せるかを返す。
func (r Recovery) Accepted() bool { return r.Token != "" }

// WithClock は、期限と猶予の判定に使う時計を差し替える。httpserver と
// browserauth のテストが時計を差し替えるために使い、製品は NewStore の
// time.Now のまま使う。別パッケージ（httpserver）のテストからも呼ぶので、
// export_test.go ではなくここに置く。
func (s *Store) WithClock(now func() time.Time) *Store {
	s.now = now
	return s
}

func (s *Store) Path() string {
	return filepath.Join(s.workspace.Root(), filepath.FromSlash(PathRelative))
}

// HasRegistrations は、このマシンに期限内の登録済みブラウザがあるかを返す。
func (s *Store) HasRegistrations() (bool, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return false, err
	}
	return len(s.live(stored.Registrations)) > 0, nil
}

// Port returns the device-local browser origin port, if one has been selected.
func (s *Store) Port() (int, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	return stored.Port, err
}

// SetPort persists the browser origin without putting it in sync metadata.
// A registration is an origin capability. Moving to another port changes that
// origin, so every capability issued for the previous port is revoked in the
// same atomic state update. Reusing the same port preserves restart recovery.
func (s *Store) SetPort(port int) error {
	if handoff.EnginePort(port) != nil {
		return ErrInvalidDocument
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return err
	}
	if stored.Port == port {
		return nil
	}
	stored.Port = port
	stored.Registrations = []registration{}
	s.rotations = map[string]rotation{}
	return s.write(stored)
}

// Recover は、ブラウザが提示した登録 token を検証し、受け付けたなら差し替え後の
// 新しい token を返す。呼び出し側は新しい token を保存させる。
//
// 差し替え前の token は猶予のあいだだけ同じ新 token を返す。猶予の後に提示された
// 退役 token は、何世代前のものでも盗まれたものとみなし、その登録を消して拒否する。
func (s *Store) Recover(presented string) (Recovery, error) {
	if !randomid.IsToken(presented) {
		return Recovery{}, nil
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return Recovery{}, err
	}
	now := s.now()
	presentedHash := hashToken(presented)
	live := s.live(stored.Registrations)
	s.pruneRotations(live)
	if index := indexOf(live, presentedHash, currentHash); index >= 0 {
		token, err := randomid.Token(s.random)
		if err != nil {
			return Recovery{}, err
		}
		live[index].Retired = retire(live[index].Retired, live[index].Hash)
		live[index].Hash = hashToken(token)
		live[index].LastUsedAt = now
		stored.Registrations = live
		if err := s.write(stored); err != nil {
			return Recovery{}, err
		}
		s.rotateCachedTokens(presentedHash, token, now.Add(rotationGrace))
		registration := s.identifiers.rotate(presentedHash, live[index].Hash)
		return Recovery{Token: token, Registration: registration}, nil
	}
	if recent, ok := s.rotations[presentedHash]; ok && now.Before(recent.until) {
		return Recovery{Token: recent.token, Registration: s.identifiers.of(hashToken(recent.token))}, nil
	}
	stolen, err := s.removeCloned(stored, live, presentedHash)
	return Recovery{Stolen: stolen}, err
}

// RevokeCloned は、bootstrap で入り直すブラウザが添えた token が、猶予を過ぎた退役 token なら、Recover と
// 同じく複製とみなして登録を消し、その識別子を返す。そうでなければ何もせず空を返す。
func (s *Store) RevokeCloned(presented string) (string, error) {
	if !randomid.IsToken(presented) {
		return "", nil
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return "", err
	}
	presentedHash := hashToken(presented)
	live := s.live(stored.Registrations)
	s.pruneRotations(live)
	if recent, ok := s.rotations[presentedHash]; ok && s.now().Before(recent.until) {
		return "", nil
	}
	return s.removeCloned(stored, live, presentedHash)
}

// removeCloned は、presentedHash が退役 token なら、その登録を消して識別子を返す。猶予を過ぎた退役 token の
// 提示は、正規のブラウザと複製の片方が既に新しい token で動いているので、複製された token である。
// 登録ごと失効する。猶予のうちかは呼び出し側が先に確かめる。mutex を持って呼ぶ。
func (s *Store) removeCloned(stored document, live []registration, presentedHash string) (string, error) {
	index := indexOf(live, presentedHash, retiredHashes)
	if index < 0 {
		return "", nil
	}
	stolen := s.identifiers.of(live[index].Hash)
	stored.Registrations = append(live[:index:index], live[index+1:]...)
	if err := s.write(stored); err != nil {
		return "", err
	}
	s.pruneRotations(stored.Registrations)
	return stolen, nil
}

// Forget は、提示された token の登録を消し、その識別子を返す。サインアウトした
// ブラウザは engine の再起動後にこの token で入り直せなくなる。差し替え猶予中の
// 旧 token も同じ登録を指すので受け付ける。知らない token は何もせず空を返す。
func (s *Store) Forget(presented string) (string, error) {
	if !randomid.IsToken(presented) {
		return "", nil
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return "", err
	}
	presentedHash := hashToken(presented)
	live := s.live(stored.Registrations)
	s.pruneRotations(live)
	index := indexOf(live, presentedHash, currentHash)
	if index < 0 {
		index = indexOf(live, presentedHash, retiredHashes)
	}
	if index < 0 {
		if recent, ok := s.rotations[presentedHash]; ok {
			index = indexOf(live, hashToken(recent.token), currentHash)
		}
	}
	if index < 0 {
		return "", nil
	}
	forgotten := s.identifiers.of(live[index].Hash)
	stored.Registrations = append(live[:index:index], live[index+1:]...)
	if err := s.write(stored); err != nil {
		return "", err
	}
	s.pruneRotations(stored.Registrations)
	return forgotten, nil
}

// Register keeps the token of an existing valid registration and records the bootstrap
// as its use. A one-time bootstrap may call it with an empty or stale value to enrol the
// current browser and receive a new token.
func (s *Store) Register(presented string) (string, bool, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	stored, err := s.load()
	if err != nil {
		return "", false, err
	}
	live := s.live(stored.Registrations)
	s.pruneRotations(live)
	now := s.now()
	if randomid.IsToken(presented) {
		if index := indexOf(live, hashToken(presented), currentHash); index >= 0 {
			// `sshc open` だけで入るブラウザも使われている。記録しないと、上限に
			// 達したときや30日後に、使っていないブラウザとして消される。
			live[index].LastUsedAt = now
			stored.Registrations = live
			return "", false, s.write(stored)
		}
	}
	token, err := randomid.Token(s.random)
	if err != nil {
		return "", false, err
	}
	if len(live) >= MaxRegistrations {
		// 登録順ではなく使った順で選ぶ。毎日使うブラウザを、一度だけ開いた
		// プライベートウィンドウや別のブラウザの登録より先に押し出さない。
		longestUnused := leastRecentlyUsed(live)
		live = append(live[:longestUnused:longestUnused], live[longestUnused+1:]...)
	}
	stored.Registrations = append(live, registration{Hash: hashToken(token), IssuedAt: now, LastUsedAt: now})
	if err := s.write(stored); err != nil {
		return "", false, err
	}
	s.pruneRotations(stored.Registrations)
	return token, true, nil
}

// live は、期限内の登録だけを返す。
func (s *Store) live(registrations []registration) []registration {
	now := s.now()
	kept := make([]registration, 0, len(registrations))
	for _, entry := range registrations {
		if now.Before(entry.LastUsedAt.Add(RegistrationLifetime)) {
			kept = append(kept, entry)
		}
	}
	return kept
}

// leastRecentlyUsed は、最後に使ってから最も時間の経った登録の位置を返す。
// 最後に使った時刻が同じなら、先に発行された方を選ぶ。
func leastRecentlyUsed(registrations []registration) int {
	oldest := 0
	for index, entry := range registrations {
		candidate := registrations[oldest]
		if entry.LastUsedAt.Before(candidate.LastUsedAt) ||
			entry.LastUsedAt.Equal(candidate.LastUsedAt) && entry.IssuedAt.Before(candidate.IssuedAt) {
			oldest = index
		}
	}
	return oldest
}

func currentHash(entry registration) []string   { return []string{entry.Hash} }
func retiredHashes(entry registration) []string { return entry.Retired }

// retire は、退役した token のハッシュを古い順の列の末尾に足し、MaxRetiredTokens を
// 超えた古い世代を落とす。
func retire(retired []string, hash string) []string {
	retired = append(retired, hash)
	if len(retired) > MaxRetiredTokens {
		retired = retired[len(retired)-MaxRetiredTokens:]
	}
	return retired
}

// indexOf は、field のどれかが hash と一致する登録の位置を定数時間の比較で探す。
func indexOf(registrations []registration, hash string, field func(registration) []string) int {
	found := -1
	for index, entry := range registrations {
		for _, candidate := range field(entry) {
			if candidate != "" && subtle.ConstantTimeCompare([]byte(candidate), []byte(hash)) == 1 {
				found = index
			}
		}
	}
	return found
}

func hashToken(token string) string {
	digest := sha256.Sum256([]byte(token))
	return base64.RawURLEncoding.EncodeToString(digest[:])
}

func (s *Store) load() (document, error) {
	contents, err := s.workspace.FileSystem().ReadFile(s.Path())
	if errors.Is(err, fs.ErrNotExist) {
		return document{SchemaVersion: SchemaVersion, Registrations: []registration{}}, nil
	}
	if err != nil {
		return document{}, err
	}
	var header struct {
		SchemaVersion int `json:"schemaVersion"`
	}
	if json.Unmarshal(contents, &header) == nil && header.SchemaVersion > 0 && header.SchemaVersion < SchemaVersion {
		// 古い形式は読まない。登録はブラウザを一度 `sshc open` で開き直せば作り
		// 直せるので、形式が変わったマシンでは登録なしから始める。
		return document{SchemaVersion: SchemaVersion, Registrations: []registration{}}, nil
	}
	var stored document
	if err := strictjson.Decode(contents, &stored); err != nil {
		return document{}, fmt.Errorf("%w: %v", ErrInvalidDocument, err)
	}
	if stored.SchemaVersion != SchemaVersion ||
		len(stored.Registrations) > MaxRegistrations ||
		(stored.Port != 0 && handoff.EnginePort(stored.Port) != nil) {
		return document{}, ErrInvalidDocument
	}
	seen := make(map[string]bool, len(stored.Registrations))
	for _, entry := range stored.Registrations {
		if !validHash(entry.Hash) || seen[entry.Hash] || len(entry.Retired) > MaxRetiredTokens ||
			entry.IssuedAt.IsZero() || entry.LastUsedAt.IsZero() {
			return document{}, ErrInvalidDocument
		}
		seen[entry.Hash] = true
		for _, retired := range entry.Retired {
			if !validHash(retired) {
				return document{}, ErrInvalidDocument
			}
		}
	}
	stored.Registrations = append([]registration(nil), stored.Registrations...)
	return stored, nil
}

func validHash(encoded string) bool {
	decoded, err := base64.RawURLEncoding.DecodeString(encoded)
	return err == nil && len(decoded) == sha256.Size
}

func (s *Store) write(stored document) error {
	if err := s.workspace.EnsureDirectory(s.workspace.StateDir()); err != nil {
		return err
	}
	stored.SchemaVersion = SchemaVersion
	if stored.Registrations == nil {
		stored.Registrations = []registration{}
	}
	contents, err := json.MarshalIndent(stored, "", "  ")
	if err != nil {
		return err
	}
	contents = append(contents, '\n')
	return storage.WriteAtomicFile(s.workspace.FileSystem(), s.Path(), temporaryName, storage.FilePermission, contents)
}
