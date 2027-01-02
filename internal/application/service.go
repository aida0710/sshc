package application

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"sync"

	"sshc/internal/config"
	"sshc/internal/configresolver"
	"sshc/internal/effective"
	"sshc/internal/secret"
	"sshc/internal/storage"
)

const entryFileName = "config"

// ErrNotEditable は、設定として扱えないファイルへの操作を断る。
var ErrNotEditable = errors.New("file is not editable through this application")

// ErrNotConfigurationFile は、名前か中身から SSH の設定ファイルでないと分かるパスへの操作を断る。
var ErrNotConfigurationFile = fmt.Errorf("%w: not a configuration file", ErrNotEditable)

type Service struct {
	workspace *storage.Workspace
	manager   *storage.Manager
	resolver  config.Resolver
	metadata  *MetadataStore
	entryPath string

	saveMutex       sync.Mutex
	keyPassphrases  KeyPassphraseVerifier
	startupSnippets StartupSnippets
	remoteSessions  RemoteSessions
	vault           *secret.Service
	// factsFor は、トークン展開と既定の GlobalKnownHostsFile に要るこのマシンの事実を読む。
	// テストは本物の /etc/ssh の known_hosts へ届かないように差し替える。
	factsFor func(home string) effective.LocalFacts

	// machineID はこのマシンの ID で、PrepareMachine が決める（machine_identity.go）。
	machineID string
	// stateMemory は、このマシンの今の状態のうち、まだ書いていないものを持つ（machine_state.go）。
	stateMemory machineStateMemory
	// settingsListeners は、設定が変わったかもしれないときに呼ぶ関数である（settings_effective.go）。
	settingsListeners []func()
	// stateListeners は、このマシンの今の状態を書いたときに呼ぶ関数である（machine_state.go）。
	stateListeners []func()
}

func resolverFor(workspace *storage.Workspace) config.Resolver {
	resolver := configresolver.ForWorkspace(workspace)
	resolver.GeneratedRegion = GeneratedRegion
	return resolver
}

func NewService(workspace *storage.Workspace, manager *storage.Manager) *Service {
	service := &Service{
		workspace: workspace,
		manager:   manager,
		resolver:  resolverFor(workspace),
		metadata:  NewMetadataStore(workspace),
		entryPath: filepath.Join(workspace.Root(), entryFileName),
		factsFor:  LocalFactsFor,
	}
	// グループの共通設定の Host 行を、接続先としても alias の重複としても数えない。
	// 計画中の変更を重ねて読むリゾルバも、これを写して使う。
	service.resolver.GroupsFile = service.AbsoluteGroupsPath
	manager.Validate = service.validate
	return service
}

// SetVault は、設定と Vault を 1 つの変更として書くユースケースが使う Vault を
// 渡す。Vault のファイルがまだ無い構成でも渡す。nil のままだと、接続の作成・更新で
// Vault を書く変更は secret.ErrNoVault で、鍵のパス変更は ErrKeyPassphraseVaultMissing
// で断り、alias の改名は設定だけを書く。
//
// 渡した Vault には、このマシンが使うプリセットの自動ロックの時間を移す。以後は、設定が
// 変わりうる操作のたびに移し直す（SettingsMayHaveChanged）。
//
// 生成時ではなく setter で受けるのは、engine の組み立てで Vault がこの service のあとに
// 作られるからである。鍵の検証（SetKeyPassphraseVerifier）と起動スニペット
// （SetStartupSnippets）も同じ理由で setter で受ける。鍵の一覧
// （keys.Inventory）は、要求のたびにディスクから読むスナップショットなので、呼び出しごとの
// 引数で受ける。
func (s *Service) SetVault(vault *secret.Service) {
	s.vault = vault
	s.applyVaultAutoLock()
}

func (s *Service) displayPath(absolute string) string {
	reference := NewFileRef(s.workspace.Root(), absolute)
	if reference.External {
		return reference.Absolute
	}
	return reference.Path
}

// preconditionFor は、readFile で読んだ内容を、あとの commit がディスクと比べる事前
// 条件にする。無かったファイルは、無いままであることを条件にする。
func preconditionFor(contents []byte, exists bool) storage.Precondition {
	if !exists {
		return storage.Precondition{}
	}
	return storage.Precondition{Exists: true, Digest: storage.Digest(contents)}
}

func (s *Service) readFile(absolute string) (contents []byte, exists bool, err error) {
	contents, err = s.workspace.FileSystem().ReadFile(absolute)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return contents, true, nil
}

// localFacts は、トークン展開と既定の GlobalKnownHostsFile に要るこのプロセスの事実である。
func (s *Service) localFacts() effective.LocalFacts {
	return s.factsFor(s.workspace.Home())
}

func (s *Service) resolve() (*config.Graph, error) {
	return s.resolver.Resolve(s.entryPath)
}

func (s *Service) resolveWith(pending map[string][]byte) (*config.Graph, error) {
	resolver := s.resolver
	resolver.Loader = overlayLoader{base: s.resolver.Loader, pending: pending}
	return resolver.Resolve(s.entryPath)
}

func diskOrNil(contents []byte, exists bool) []byte {
	if !exists {
		return nil
	}
	if contents == nil {
		return []byte{}
	}
	return contents
}
