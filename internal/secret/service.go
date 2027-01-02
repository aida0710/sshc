package secret

import (
	"errors"
	"sync"
	"time"

	"sshc/internal/storage"
)

var (
	// ErrLocked は、このセッションでパスフレーズがまだ与えられていないことを報告する。
	ErrLocked = errors.New("the password vault is locked")
	// ErrAlreadyExists は、すでに vault を持つワークスペースに対して Initialise が
	// 呼ばれたことを報告する。上書きすれば、保存済みのパスワードがすべて破壊され、
	// 元に戻す手段はない。
	ErrAlreadyExists = errors.New("this workspace already has a password vault")
	// ErrStoredVaultUnopenable は、ディスクの vault のファイルを、いま使っている鍵で開けないことを報告する。
	ErrStoredVaultUnopenable = errors.New("the stored vault does not open with the key in use")
	// ErrNoVault は、まだ何も作られていないことを報告する。
	ErrNoVault = errors.New("this workspace has no password vault yet")
	// ErrNoPassword は、その alias に何も保存されていないことを報告する。
	ErrNoPassword = errors.New("no password is stored for that host")
	// ErrNoPasswordMutation は、要求が vault の意味上の状態を変えないことを報告する。
	ErrNoPasswordMutation = errors.New("password mutation makes no change")
	// ErrCredentialAlreadyExists は、新しい共有の認証情報が既存名を上書きするのを防ぐ。
	ErrCredentialAlreadyExists = errors.New("a credential of that kind already has that name")
	// ErrUnknownPasswordMutation は接続作成が扱う三つのパスワード源以外を拒否する。
	ErrUnknownPasswordMutation = errors.New("that is not a password mutation kind")
	// ErrUnknownTOTPMutation は接続編集が扱うTOTP割り当て以外を拒否する。
	ErrUnknownTOTPMutation = errors.New("that is not a TOTP mutation kind")
	// ErrPasswordBindingRequired prevents an account-password assignment from
	// bypassing the resolved authentication-destination check.
	ErrPasswordBindingRequired = errors.New("an authentication destination binding is required")
	// ErrStorageBusy は、別のworkspace更新が完了せずvaultを書き込めないことを報告する。
	// HTTP層へstorage実装を公開せず、ユーザーに再試行可能な競合として伝える境界である。
	ErrStorageBusy = storage.ErrWorkspaceBusy
	// ErrTooManyBackups は、世代バックアップが多すぎて、1 回のトランザクションで
	// 暗号化し直せないことを報告する。マスターパスワード変更と、未対応の vault の
	// 復旧・リセットはバックアップをすべて暗号化し直すので、件数が storage の上限を
	// 超えると何も書かずに断る。HTTP 層へ storage 実装を公開しない境界である。
	ErrTooManyBackups = storage.ErrTransactionTooLarge
	// ErrRecoveryNotNeeded は現行vaultに対する復旧・再作成を拒否する。復旧APIが
	// 通常のvaultを置き換える破壊的な近道にならないための境界である。
	ErrRecoveryNotNeeded = errors.New("the current vault does not need format recovery")
	// ErrNoCompatibleBackup は、現行schemaとして開ける世代backupが見つからないことを
	// 報告する。探索は現在のvaultを変更しない。
	ErrNoCompatibleBackup = errors.New("no compatible vault backup was found")
)

// StorageBusyWait は、ErrStorageBusy を返すまでに別の workspace 更新を待つ上限である。
// ErrStorageBusy と同じく、HTTP 層が storage を import せずに待ち時間を伝えるための別名である。
const StorageBusyWait = storage.MutationLockWait

// IdleTimeout は、最後に画面を操作するか認証情報を使用してから vault を自動ロックするまでの時間。
// engine の起動形態にかかわらず適用する。
const IdleTimeout = 12 * time.Hour

// Service は、プロセスの寿命のあいだ、開いた vault を所有する。
//
// 導出された鍵はこの構造体で保持し、ログやAPIへ返さない。パスワードなしの
// 場合だけ、導出元となるマシン専用の乱数をローカルファイルへ保存する。
//
// 復号した値を外へ返すのは次のメソッドだけである。値を返す手段を足すときは
// ここへ並べ、監査の対象から漏れないようにする。
//   - BoundFor、KeyPassphraseFor: 接続に使うパスワード、TOTP の provisioning
//     data、鍵のパスフレーズ。埋め込みターミナルと /cli/connect が使う。
//   - Credential、TOTPCodes: 名前付きの認証情報の値（reveal）と TOTP のコード。
//   - VPNSecrets: VPN プロファイルのシークレット。
//   - SyncSettings: 同期の設定と同期の鍵。
//   - TravelDocument: 同期で持ち出す、復号した vault 文書。
//   - OpenDocument: vault の鍵で暗号化したアプリケーションの文書（snippets など）。
type Service struct {
	workspace    *storage.Workspace
	transactions *storage.Manager
	now          func() time.Time
	// migrationsは、復号後の文書へ適用できる連続したschema更新である。
	// 本番ではpackageの固定registryを使い、testだけが失敗点とatomic性を注入する。
	migrations migrationRegistry

	// sleep は拒否がどう待つかを表す。テストがバックオフを実際に消費せずに観測できる
	// よう注入する。
	sleep func(time.Duration)

	// mutationMutex は vault の disk と memory のバージョンをまたぐ変更を直列化する。storage
	// commit はバックアップを暗号化するために下の mutex を再取得するので、commit 中に保持
	// するのはこちらだけである。
	mutationMutex sync.Mutex
	mutex         sync.Mutex
	vault         *Vault
	passwordless  bool
	// backupVaultは、未commitの候補鍵で世代backupを暗号化する間だけ存在する。
	// open/useはこれを返さないため、diskのcommit pointより先に候補が公開されない。
	backupVault *Vault
	baseline    []byte
	// lastMigrationは、この実行で最後にunlockが自動更新したバージョンだけをstatusへ運ぶ。
	// シークレットを含まず、lockまたは通常unlockで消える。
	lastMigration Migration
	// refusals は、連続して誤ったマスターパスワードの回数を数える。これが、拒否のたび
	// に前回より遅く応答させている。
	refusals int
	// used は、シークレットが最後に読み書きされたか、ユーザーが最後に画面を操作した
	// （UserOperated）時刻。ステータスの読み取りは意図的に「使用」に含めない。開いた
	// ブラウザタブは画面がマウントされるたびにそれを尋ねるので、忘れられたタブがひとつある
	// だけで、マシンの電源が入っているあいだじゅう vault が開いたままになってはならない。
	used time.Time
	// idle は、触れられないまま閉じるまでの時間である。
	// 決めるのは engine を起動した側である。ここは、自分が画面のあるマシンに
	// 居るのかサーバに居るのかを知らない。
	idle time.Duration
	// unattended は、いま走っている「誰も見ていない」呼び出しの数。0 でない
	// あいだ、use はアイドルの時計に触れない。
	unattended int
	// protectedDocuments are application documents sealed by the same master
	// key as the vault. They participate in password rotation atomically, but
	// keep their own plaintext schemas and package ownership.
	protectedDocuments []ProtectedDocument
	// afterLock は、開いていた vault が閉じた直後に呼ぶ（SetAfterLock）。nil なら
	// 何もしない。
	afterLock func()
	// lockWatch は、今開いている vault が閉じたときに閉じる（WatchLock）。受け手が居なければ nil。
	lockWatch chan struct{}
	// idleDeadlineMoved は、自動ロックの期限が早まりうる変化を LockWhenIdle へ伝える
	// （idleDeadlineMayBeEarlier）。
	idleDeadlineMoved chan struct{}
	// travelDigestRekey は、vault の鍵が変わる変更に載せる同期の記録の書き換えを
	// 作る（SetTravelDigestRekey）。nil なら何も載せない。
	travelDigestRekey func(TravelDigestRekey) ([]storage.Change, error)
}

// ProtectedDocument registers one master-key encrypted application document.
// Validate must reject malformed plaintext before a password rotation can
// discard the old key generation.
type ProtectedDocument struct {
	Path     string
	Validate func([]byte) error
}

// State は status surface が一度に公開する vault の状態である。
type State struct {
	Exists        bool
	Unlocked      bool
	LastMigration Migration
	Passwordless  bool
}

// NewService はロックされたサービスを返す。Unlock まで何も読めない。
func NewService(workspace *storage.Workspace, transactions *storage.Manager, now func() time.Time) *Service {
	return &Service{
		workspace:    workspace,
		transactions: transactions,
		now:          now,
		migrations:   registeredDocumentMigrations,
		idle:         IdleTimeout,
		// 知らせは「数え直せ」の1種類なので、1つ持てば足りる。
		idleDeadlineMoved: make(chan struct{}, 1),
	}
}

// RegisterProtectedDocument makes path part of master-password rotation and
// unsupported-vault reset. Registration happens during engine construction,
// before the service is exposed to concurrent callers.
func (s *Service) RegisterProtectedDocument(document ProtectedDocument) error {
	if document.Path == "" || document.Validate == nil {
		return errors.New("protected document registration is invalid")
	}
	resolved, err := s.workspace.ResolveForWrite(document.Path)
	if err != nil {
		return err
	}
	s.mutex.Lock()
	defer s.mutex.Unlock()
	for _, existing := range s.protectedDocuments {
		if existing.Path == resolved {
			return errors.New("protected document is already registered")
		}
	}
	document.Path = resolved
	s.protectedDocuments = append(s.protectedDocuments, document)
	return nil
}

// SealDocument and OpenDocument protect an application-owned document with
// the current master key without exposing that key.
func (s *Service) SealDocument(plaintext []byte) ([]byte, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	vault := s.use()
	if vault == nil {
		return nil, ErrLocked
	}
	return vault.SealBytes(plaintext)
}

func (s *Service) OpenDocument(sealed []byte) ([]byte, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	vault := s.use()
	if vault == nil {
		return nil, ErrLocked
	}
	return vault.OpenBytes(sealed)
}
