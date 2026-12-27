package httpserver

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/application"
	"sshc/internal/browserauth"
	"sshc/internal/buildinfo"
	"sshc/internal/diagnostics"
	"sshc/internal/fontlibrary"
	"sshc/internal/handoff"
	"sshc/internal/knownhosts"
	"sshc/internal/loopbackpeer"
	"sshc/internal/machinestatus"
	"sshc/internal/platform"
	"sshc/internal/recent"
	"sshc/internal/releasewatch"
	"sshc/internal/remotekey"
	"sshc/internal/remotesync"
	"sshc/internal/secret"
	"sshc/internal/selfupdate"
	"sshc/internal/session"
	sshcSFTP "sshc/internal/sftp"
	"sshc/internal/snippets"
	"sshc/internal/sshclient"
	"sshc/internal/terminal"
	"sshc/internal/terminalopen"
	"sshc/internal/terminalrestore"
	"sshc/internal/terminalworkspace"
	"sshc/internal/vpn"
	"sshc/internal/vpnprofile"
)

type Options struct {
	// CLISecret は `sshc ssh <alias>` が提示すべきものである。実行のたびに
	// 発行して state directory に書き込むため、kill されたプロセスが
	// 残した handoff は、誰にも受け付けられない secret を運ぶことになる。
	CLISecret string
	// ConnectWarnings は OpenSSH がそのホストに対して実行するディレクティブを
	// 指定する。これにより command line は接続中ではなく接続前にそれらを言える。
	ConnectWarnings func(alias string) []string
	// ConnectAliases は、その接続に現れる alias を ProxyJump の手前も含めて
	// 返す。保存済みパスワードを渡す相手をそこに限るために使う。
	ConnectAliases func(alias string) []string
	// ConnectBindings は、その接続に現れる alias ごとの認証先の digest を、接続が
	// 組み立てるとおりに返す（CLIHandlers.RouteBindings）。nil なら CLI へ保存済みの
	// パスワードと TOTP を渡さない。
	ConnectBindings func(alias string) (map[string]string, error)
	// Updates はプロジェクトのリリースを調べる。nil の場合、バージョンを
	// 報告するのみで何も提示しない。比較すべきリリースを持たないビルドが
	// すべきことはこれである。
	Updates    *releasewatch.Watcher
	SelfUpdate *selfupdate.Service
	About      *buildinfo.Info
	Listener   net.Listener
	Sessions   *session.Manager
	// BrowserAuth keeps only hashes of browser enrolment capabilities. It is
	// device-local state and lets a fixed-origin bookmark recover after restart.
	BrowserAuth *browserauth.Store
	UI          fs.FS
	Version     string
	Owner       handoff.Owner
	// StopEngine は engine の停止を要求する。nil の場合、停止 API は未実装として応答する。
	StopEngine func()
	// ProtocolVersion は handoff と同じ CLI contract のバージョンである。
	ProtocolVersion int
	Logger          *slog.Logger
	Config          *application.Service
	// Fonts は、ユーザーが選んだときにだけ取得するフォントを持つ。
	Fonts *fontlibrary.Library
	// VPN は、接続ごとのVPNルートを持つ。nil なら、この engine はルートを扱わない。
	VPN *vpn.Manager
	// VPNProfiles は、VPN の設定・シークレット・ルートをひとつの操作として扱う。VPN と一緒に渡す。
	VPNProfiles *vpnprofile.Service
	Keys        KeyService
	// Connect は、alias ひとつ分の対話セッションを開く。合成の根が組み立てる。
	Connect terminalopen.Connector
	// ResolveTarget は、alias をこのエンジンの SSH の設定で解決する。接続はしない。
	ResolveTarget func(alias string) (sshclient.Target, error)
	// RemoteEngines は、SSH の接続先のエンジンへの中継と、実行先としての取り次ぎを持つ。
	// nil なら `sshc open <alias>` と実行先の受け口を登録しない。
	RemoteEngines RemoteEngineDirectory
	Diagnostics   *diagnostics.Service
	KnownHosts    *knownhosts.Service
	RemoteKeys    *remotekey.Service
	// Recent は、このマシンで成功した接続を現在の設定へ解決する。
	Recent *recent.Service
	// MachineStatus は、このエンジンが動くマシンの状態を読む。nil なら CPU の使用率の無い状態を返す。
	MachineStatus *machinestatus.Sampler
	SFTP          *sshcSFTP.Service
	// SFTPTransferStatePath stores the device-local transfer ledger. Empty keeps
	// the historical in-memory behavior used by small handler tests.
	SFTPTransferStatePath string
	// SFTPDownloadSpoolRoot is where downloads are prepared before they are
	// sent (see sftp.NewTransferManager). Empty leaves downloads unavailable;
	// the caller that could not find a place reports why.
	SFTPDownloadSpoolRoot string
	Snippets              *snippets.Service
	// Vault は、アカウントのパスワード、鍵のパスフレーズ、TOTP、同期の設定、
	// VPN のシークレットを暗号化して持ち、マスターパスワードでのロックとロックの解除を扱う。
	// nil の service は /api/v1/passwords と /api/v1/credentials のルートを未登録の
	// ままにする。これは、それを配線しないテストが当てにしていることである。
	Vault *secret.Service
	// Sync はワークスペースを object store へ運ぶ。nil の service は
	// すべての sync ルートを未登録のままにする。
	Sync *remotesync.Service
	// AutoSync は自動同期の巡回処理。nil でも手動同期 API は登録する。
	AutoSync *remotesync.Auto
	// Terminals は埋め込みターミナルのセッションを持つ。nil の registry は
	// セッションのルートと WebSocket を未登録のままにする。これは、それを
	// 配線しないテストが当てにしていることである。
	Terminals *terminal.Registry
	// TerminalWorkspaces は、セッションをまとめるワークスペースの定義を持つ。
	TerminalWorkspaces *terminalworkspace.Service
	// TerminalRestore は、前のエンジンが止まったときに開いていたセッションを持つ。
	// nil なら開き直しの受け口を登録しない。
	TerminalRestore *terminalrestore.Service
	// TerminalRestartPrograms は、開き直すときに、前のシェルで走っていたプログラムを同じ会話で起動し直すかを
	// 選ばせるかを返す。nil なら選ばせない。
	TerminalRestartPrograms func() bool
	// ConnectionOpened は、SSHセッションとstream ticketの両方を作れたあとに呼ぶ。
	ConnectionOpened func(alias string)
	// TerminalStartDirectory は、ローカルシェルが始まる場所を返す。空なら
	// このプロセスの作業ディレクトリを継ぐ。それは誰も選んでいない場所である。
	TerminalStartDirectory func() string
	// LoginShell は、PTY の中で起動するローカルシェルを解決する。
	// PATH を見ず、絶対パスかエラーを返す。
	LoginShell func() (string, error)
	// LocalShellProfiles are detected executable/argv pairs; the browser receives
	// IDs only and can never provide an arbitrary command line.
	LocalShellProfiles        func() []platform.ShellProfile
	TerminalLocalShellProfile func() string
	// TerminalEnvironment は、ターミナルのセッションが継ぐ環境である。これはユーザーが
	// 自分で行ったであろう接続なので、検査が使う最小環境ではなくユーザー本人の環境を継ぐ。
	TerminalEnvironment func() []string
}

var ErrNonLoopbackListener = errors.New("listener must use " + handoff.EngineHost)

const (
	// requestHeaderTimeout は、接続またはkeep-aliveの次のリクエストでヘッダが揃うまで待つ上限。
	// 何も送らない接続を抱え続けないためで、loopbackのブラウザとCLIには十分に長い。
	requestHeaderTimeout = 5 * time.Second
	// idleConnectionTimeout は、リクエストを終えたkeep-alive接続を次のリクエストまで残す上限。
	// ブラウザが自分で閉じる長さ（Firefoxは115秒、Chromiumは5分）より長くして正規の接続は
	// 先に切らず、放置された接続や異常終了したクライアントの接続だけを回収する。
	idleConnectionTimeout = 6 * time.Minute
)

type Server struct {
	listener  net.Listener
	http      *http.Server
	url       string
	engine    *echo.Echo
	transfers interface{ Close() error }

	// baseCancel は、停止開始時に全リクエストと WebSocket の context を取り消す。
	baseCancel context.CancelFunc

	// 停止状態と通知は同じ mutex で保護する。要求の開始と終了も同じ
	// mutex を使い、受付可否と実行中件数を一貫して更新する。
	mutex    sync.Mutex
	waiters  *sync.Cond
	stopping bool
	inFlight int

	begun       bool
	forced      bool
	outstanding int
	joined      []error
	waiting     bool
	waited      bool
	waitErr     error
}

func (s *Server) condition() *sync.Cond {
	if s.waiters == nil {
		s.waiters = sync.NewCond(&s.mutex)
	}
	return s.waiters
}

// BeginStopping は、新しい変更、Upgrade、SFTP data-plane 要求を断り始め、
// 配ったリクエスト用 context を取り消す。冪等である。
//
// 通常の読み取りは断らない。停止の途中でも状態は見られるべきである。
// ただしSFTPのGET／HEADはSSH transport、plaintext spool、transfer jobを所有する
// data-plane操作なので、終了資源との競合を避けるため変更要求と同じ境界で止める。
func (s *Server) BeginStopping() {
	s.mutex.Lock()
	if s.stopping {
		s.mutex.Unlock()
		return
	}
	s.stopping = true
	s.condition().Broadcast()
	cancel := s.baseCancel
	s.mutex.Unlock()
	if cancel != nil {
		cancel()
	}
}

// BeginShutdown は graceful な停止を頼み、送り出したところで返る。
// 待たない。待つのは Wait だけである。
func (s *Server) BeginShutdown() {
	s.mutex.Lock()
	if s.begun {
		s.mutex.Unlock()
		return
	}
	s.begun = true
	s.outstanding++
	s.mutex.Unlock()
	go s.record(func() error { return s.http.Shutdown(context.Background()) })
}

// ForceClose は listener と実行中接続を閉じる。完了は Wait で待つ。
func (s *Server) ForceClose() {
	s.mutex.Lock()
	if s.forced {
		s.mutex.Unlock()
		return
	}
	s.forced = true
	s.outstanding++
	s.mutex.Unlock()
	go s.record(s.http.Close)
}

func (s *Server) record(call func() error) {
	err := call()
	s.mutex.Lock()
	if err != nil {
		s.joined = append(s.joined, err)
	}
	s.outstanding--
	s.condition().Broadcast()
	s.mutex.Unlock()
}

// Wait は、唯一の合流点である。
//
// 送り出した graceful/force と、停止より前に入場した変更・Upgrade の退場を
// 待つ。強制的に接続を閉じたあとも待つ。これは二度目の猶予ではなく、
// engine lock を手放すことが状態変更と重ならないための壁である。取り消しを
// 無視するハンドラは、2 台目のエンジンを許すよりロックを握らせておく。
func (s *Server) Wait() error {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.waited {
		return s.waitErr
	}
	if s.waiting {
		for !s.waited {
			s.condition().Wait()
		}
		return s.waitErr
	}
	s.waiting = true
	// ForceClose は Wait の後から仕事を足す。一度ゼロを見たら終わり、では
	// 締切とちょうど同時に最後の要求が退場したときに壁が消える。
	for s.outstanding > 0 || s.inFlight > 0 {
		s.condition().Wait()
	}
	transfers := s.transfers
	if transfers != nil {
		// A remote Close may block in transport code. Do not hold the server
		// condition mutex across it: a concurrent force request and other Wait
		// callers still need to observe the in-progress join.
		s.mutex.Unlock()
		transferErr := transfers.Close()
		s.mutex.Lock()
		if transferErr != nil {
			s.joined = append(s.joined, transferErr)
		}
		// ForceClose may have registered work while the mutex was released for
		// transport cleanup. Preserve the original Wait contract and join it too.
		for s.outstanding > 0 || s.inFlight > 0 {
			s.condition().Wait()
		}
	}
	s.waitErr = errors.Join(s.joined...)
	s.waited = true
	s.condition().Broadcast()
	return s.waitErr
}

// admit は、状態を変える要求ひとつを数えるか、断るかを原子的に決める。
func (s *Server) admit() bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if s.stopping {
		return false
	}
	s.inFlight++
	return true
}

func (s *Server) release() {
	s.mutex.Lock()
	s.inFlight--
	s.condition().Broadcast()
	s.mutex.Unlock()
}

// Route はこの server が登録したルートの 1 つである。
type Route struct {
	Method string
	Path   string
}

// Routes は登録済みの全ルートを登録順に報告する。
//
// hardening suite は自前のリストを持つ代わりにこれを列挙する。これにより
// 後の変更で追加されたルートも、誰も追加を覚えていなくてもトランスポート、
// cache、session、漏洩に関するアサーションを自動的に引き継ぐ。
func (s *Server) Routes() []Route {
	registered := s.engine.Router().Routes()
	routes := make([]Route, 0, len(registered))
	for _, info := range registered {
		routes = append(routes, Route{Method: info.Method, Path: info.Path})
	}
	return routes
}

func New(options Options) (*Server, error) {
	if options.Listener == nil {
		return nil, ErrNonLoopbackListener
	}
	tcpAddress, ok := options.Listener.Addr().(*net.TCPAddr)
	if !ok || len(tcpAddress.IP) != net.IPv4len || tcpAddress.IP.String() != handoff.EngineHost {
		return nil, ErrNonLoopbackListener
	}

	host := net.JoinHostPort(handoff.EngineHost, strconv.Itoa(tcpAddress.Port))
	e := echo.New()
	// echo の既定の logger は stdout へ書く。注入された logger だけがシークレットの混入の検査を
	// 受けるので、注入が無いときは何も出さない。
	e.Logger = slog.New(slog.DiscardHandler)
	if options.Logger != nil {
		e.Logger = options.Logger
	}
	e.Use((Security{
		ExpectedHost:   host,
		ExpectedOrigin: "http://" + host,
		Sessions:       options.Sessions,
		WatchLock:      watchVaultLock(options),
	}).Middleware)

	baseCtx, baseCancel := context.WithCancel(context.Background())
	server := &Server{listener: options.Listener, engine: e, baseCancel: baseCancel}
	// stoppingGate は Security の後、ルートハンドラの前に置く。
	//
	// 無効な Host や、`/api/` の fetch/origin/session/CSRF に反する要求は、
	// 停止中かどうかに関わらず今までどおり弾かれ、数にも入らない。逆に、
	// ルート側で検証する非 API の認証情報より stoppingGate が先に動くため、停止開始後は
	// 認証情報を確かめる前に 503 が返る。この順序はテストで
	// 固定する。
	e.Use(server.stoppingGate)

	handlers := Handlers{
		Sessions: options.Sessions, BrowserAuth: options.BrowserAuth, Version: options.Version,
		PeerMayBelongToAnotherUser: loopbackpeer.MayBelongToAnotherUser,
	}
	e.POST("/api/v1/session/bootstrap", handlers.Bootstrap)
	e.POST("/api/v1/session/recover", handlers.Recover)
	e.POST("/api/v1/session/renew", handlers.Renew)
	e.POST("/api/v1/session/confirm-registration", handlers.ConfirmRegistration)
	e.POST("/api/v1/session/sign-out", handlers.SignOut)
	e.POST("/api/v1/session/sign-out-others", handlers.SignOutOthers)
	e.GET("/api/v1/health", handlers.Health)
	if options.Config != nil {
		registerConfigRoutes(e, ConfigHandlers{Service: options.Config, Keys: options.Keys})
		registerConnectionRoutes(e, ConnectionHandlers{
			Service: options.Config, Keys: options.Keys, Recent: options.Recent,
		})
	}

	// 操作を確認するすべてのサブシステムは、自分の evidence resolver を
	// 1 つの registry に提供する。これにより、単一の POST /api/v1/actions
	// エンドポイントが、各 service に踏み込まずにそのどれにでもトークンを発行できる。
	registry := newActionRegistry(options)
	actions := ActionHandlers{Sessions: options.Sessions, Kinds: registry}

	if options.Keys != nil {
		registerKeyRoutes(e, KeyHandlers{
			Keys: options.Keys, Config: options.Config,
			Sessions: options.Sessions, Actions: actions,
		})
	}
	if options.Diagnostics != nil {
		registerDiagnosticsRoutes(e, DiagnosticsHandlers{Service: options.Diagnostics, Actions: actions})
	}
	if options.KnownHosts != nil {
		handlers := KnownHostsHandlers{Service: options.KnownHosts, Actions: actions}
		if options.Config != nil {
			handlers.ConnectionNames = options.Config.KnownHostNames
		}
		registerKnownHostsRoutes(e, handlers)
	}
	if options.RemoteKeys != nil && options.Diagnostics != nil {
		registerRemoteKeyRoutes(e, RemoteKeyHandlers{
			Service: options.RemoteKeys, Diagnostics: options.Diagnostics, Actions: actions,
		})
	}
	if options.SFTP != nil {
		transfers, err := newTransferManager(options)
		if err != nil {
			return nil, err
		}
		server.transfers = transfers
		registerSFTPRoutes(e, SFTPHandlers{Service: options.SFTP, Transfers: transfers, Actions: actions, Attempts: newConnectionAttempts(), MediaTickets: &mediaTickets{}, Thumbnails: sshcSFTP.NewThumbnailer(*options.SFTP)})
	}
	if options.Snippets != nil {
		registerSnippetRoutes(e, SnippetHandlers{Service: options.Snippets, Actions: actions, BaseContext: baseCtx})
	}
	if options.Vault != nil {
		// Eligibility and authentication-destination binding come from the
		// configuration graph. A missing configuration service leaves password
		// writes fail-closed in VaultHandlers.
		var eligibility func(string) (application.PasswordEligibility, error)
		var passwordBinding func(string) (string, error)
		if options.Config != nil {
			eligibility = options.Config.PasswordEligibility
			passwordBinding = options.Config.PasswordBinding
		}
		var keyHosts func([]string) (map[string][]string, error)
		if options.Config != nil {
			keyHosts = options.Config.KeyHosts
		}
		registerVaultRoutes(e, VaultHandlers{
			Service:     options.Vault,
			Entrance:    browserauth.Entrance{Registrations: options.BrowserAuth, Sessions: options.Sessions},
			Actions:     actions,
			KeyHosts:    keyHosts,
			Eligibility: eligibility,
			Binding:     passwordBinding,
		})
	}
	if options.Fonts != nil {
		registerFontRoutes(e, FontHandlers{Library: options.Fonts})
	}
	registerAboutRoute(e, options.Version, options.About)
	registerUpdateRoutes(e, &UpdateHandlers{Current: options.Version, Watcher: options.Updates, Service: options.SelfUpdate, Actions: actions})

	registerCLIRoutes(e, newCLIHandlers(options, host))
	if options.Sync != nil {
		registerSyncRoutes(e, SyncHandlers{
			Service: options.Sync, Vault: options.Vault, Auto: options.AutoSync,
			Actions: actions,
		})
	}
	if options.Terminals != nil {
		registerTerminalRoutes(e, newTerminalHandlers(options, actions, host))
		registerTerminalOverviewRoutes(e, TerminalOverviewHandlers{
			Machine: options.MachineStatus,
		})
		if options.RemoteEngines != nil {
			registerRemoteEngineRoutes(e, RemoteEngineHandlers{
				Engines: options.RemoteEngines, ExpectedOrigin: "http://" + host,
			})
		}
	}
	if options.VPN != nil {
		registerVPNRoutes(e, VPNHandlers{
			Config:    options.Config,
			Profiles:  options.VPNProfiles,
			VPNRoutes: options.VPN,
			Actions:   actions,
		})
	}
	if len(registry) > 0 {
		registerActionRoutes(e, actions)
	}
	static := echo.WrapHandler(spaHandler(options.UI))
	e.GET("/*", static)
	e.HEAD("/*", static)

	server.url = "http://" + host
	server.http = &http.Server{
		Handler:           e,
		ReadHeaderTimeout: requestHeaderTimeout,
		IdleTimeout:       idleConnectionTimeout,
		// 配ったリクエスト用 context は BeginStopping が一斉に取り消す。
		// これが無いと、停止の合図はハンドラの内側にも WebSocket にも届かない。
		BaseContext: func(net.Listener) context.Context { return baseCtx },
	}
	return server, nil
}

// newActionRegistry collects the evidence resolvers of every subsystem that
// confirms an operation, so that POST /api/v1/actions can issue a token for
// any of them.
func newActionRegistry(options Options) actionRegistry {
	registry := actionRegistry{}
	if options.Keys != nil {
		addKeyActions(registry, options.Keys)
	}
	if options.Diagnostics != nil {
		addDiagnosticsActions(registry, options.Diagnostics)
	}
	if options.KnownHosts != nil {
		addKnownHostsActions(registry, options.KnownHosts)
	}
	if options.SFTP != nil {
		addSFTPActions(registry, options.SFTP)
	}
	if options.Sync != nil {
		addSyncActions(registry, options.Sync)
	}
	if options.Vault != nil {
		addCredentialActions(registry, options.Vault)
	}
	if options.VPN != nil && options.VPNProfiles != nil {
		addVPNActions(registry, options.VPNProfiles)
	}
	return registry
}

// newTransferManager starts the SFTP queue with the stored settings and,
// when a state path is given, the jobs left over from the last run.
func newTransferManager(options Options) (*sshcSFTP.TransferManager, error) {
	transfers := sshcSFTP.NewTransferManager(options.SFTP, options.SFTPDownloadSpoolRoot)
	if options.SFTPDownloadSpoolRoot != "" && options.Logger != nil {
		// 起動時に使えない一時領域は、最初のダウンロードが失敗する前に分かるよう、ここで書く。あとから使えなくなった
		// ときは、失敗したダウンロードごとに sftpProblem が書く。
		if err := transfers.DownloadSpoolError(); err != nil {
			options.Logger.Warn("SFTP downloads are unavailable", "spool", options.SFTPDownloadSpoolRoot, "error", err)
		}
	}
	if options.Config != nil {
		// 保存された設定を持って起動する。範囲外の項目があっても engine は
		// 止めず、その項目だけを既定値にして、理由をログに残す。以後の更新は
		// 保存できたものだけを適用する。
		restore := func() {
			stored := engineTransferSettings(options.Config.TransferSettings())
			if rejected := transfers.RestoreTransferSettings(stored); len(rejected) != 0 && options.Logger != nil {
				options.Logger.Warn("SFTP transfer settings out of range were replaced with the defaults", "settings", rejected)
			}
		}
		restore()
		// 使うプリセットを切り替えたとき、プリセットを編集したとき、同期で設定が届いたときにも読み直す。
		options.Config.OnSettingsChanged(restore)
		transfers.EnableTransferSettingsPersistence(saveTransferSettings(options.Config))
	}
	if options.SFTPTransferStatePath != "" {
		if err := transfers.EnableQueuePersistence(options.SFTPTransferStatePath); err != nil {
			_ = transfers.Close()
			return nil, fmt.Errorf("restore SFTP transfer queue: %w", err)
		}
	}
	return transfers, nil
}

// newCLIHandlers wires the /cli/ routes that sshc commands call with the
// handoff secret.
func newCLIHandlers(options Options, host string) CLIHandlers {
	return CLIHandlers{
		Secret:          options.CLISecret,
		Vault:           options.Vault,
		Owner:           options.Owner,
		Version:         options.Version,
		ProtocolVersion: options.ProtocolVersion,
		StopEngine:      options.StopEngine,
		RemoteEngines:   options.RemoteEngines,
		WorkspaceKeys: func(alias string) ([]string, error) {
			if options.Config == nil || options.Keys == nil {
				return nil, nil
			}
			return options.Config.UnlockableWorkspaceKeys(alias, options.Keys.Inventory)
		},
		Warnings:      options.ConnectWarnings,
		Aliases:       options.ConnectAliases,
		RouteBindings: options.ConnectBindings,
		Bootstrap:     options.Sessions,
		BrowserAuth:   options.BrowserAuth,
		BaseURL:       "http://" + host,
		LiveTerminalCount: func() int {
			if options.Terminals == nil {
				return 0
			}
			return countLiveTerminals(options.Terminals.Sessions())
		},
	}
}

// watchVaultLock は、Vault のロックの状態を読む口を返す。Vault が未設定の場合も、安全側としてロック中と扱う。
func watchVaultLock(options Options) vaultLockWatch {
	if options.Vault == nil {
		return nil
	}
	return options.Vault.WatchLock
}

// watchSessionRevocation は、サインインのセッションの状態を読む口を返す。セッションの管理が未設定の場合も、
// 安全側としてサインインしていないと扱う。
func watchSessionRevocation(options Options) sessionRevocationWatch {
	if options.Sessions == nil {
		return nil
	}
	return options.Sessions.WatchRevocation
}

func newTerminalHandlers(options Options, actions ActionHandlers, host string) TerminalHandlers {
	return TerminalHandlers{
		Registry:            options.Terminals,
		Tickets:             &terminal.Tickets{},
		WatchLock:           watchVaultLock(options),
		WatchSession:        watchSessionRevocation(options),
		Snippets:            options.Snippets,
		Actions:             actions,
		Connect:             options.Connect,
		ResolveTarget:       options.ResolveTarget,
		TypedPasswords:      options.Config,
		Shell:               options.LoginShell,
		ShellProfiles:       options.LocalShellProfiles,
		DefaultShellProfile: options.TerminalLocalShellProfile,
		Environment:         options.TerminalEnvironment,
		StartDirectory:      options.TerminalStartDirectory,
		Connected:           options.ConnectionOpened,
		Workspaces:          options.TerminalWorkspaces,
		RestoreOffers:       options.TerminalRestore,
		RestartPrograms:     options.TerminalRestartPrograms,
		Startup: func(alias string) terminalopen.StartupSnippet {
			return prepareStartupSnippet(options.Snippets, options.Logger, alias)
		},
		ExpectedOrigin: "http://" + host,
	}
}

// stoppingGate は、状態を変える要求、Upgrade、SFTP data-plane要求を、
// 原子的に入場させるか断る。
//
// ルートの一覧は持たない。GET と HEAD 以外のすべて、実際の Upgrade、
// /api/v1/sftp/配下を対象にする。今日の WebSocket は /terminal/stream だが、
// 明日足されるものも誰も何も覚えていなくてもこの規則を継ぐ。
func (s *Server) stoppingGate(next echo.HandlerFunc) echo.HandlerFunc {
	return func(c *echo.Context) error {
		request := c.Request()
		// SFTP GET handlers are data-plane operations: they open SSH transports,
		// prepare plaintext spools and advance transfer jobs. Count every SFTP
		// request so shutdown cannot close the manager or release the engine while
		// a nominally read-only HTTP method still owns those resources.
		trackSFTP := strings.HasPrefix(request.URL.Path, "/api/v1/sftp/")
		if request.Method == http.MethodGet && !isUpgrade(request) && !trackSFTP {
			return next(c)
		}
		if request.Method == http.MethodHead && !trackSFTP {
			return next(c)
		}
		if !s.admit() {
			return problem(c, http.StatusServiceUnavailable, "server_stopping")
		}
		defer s.release()
		return next(c)
	}
}

func isUpgrade(request *http.Request) bool {
	for _, value := range request.Header.Values("Connection") {
		for _, token := range strings.Split(value, ",") {
			if strings.EqualFold(strings.TrimSpace(token), "upgrade") {
				return request.Header.Get("Upgrade") != ""
			}
		}
	}
	return false
}

// uiMissingMessage は、画面を組み立てずに作ったバイナリ（go install など）が、ページの代わりに返す文である。
// 画面は web のビルドが internal/ui/dist/app に書き出し、バイナリがそれを埋め込む。
const uiMissingMessage = "This sshc binary was built without its web UI. " +
	"Install sshc from a release or Homebrew, or build it from the repository with make build."

func spaHandler(assets fs.FS) http.Handler {
	return http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.Method != http.MethodGet && request.Method != http.MethodHead {
			http.Error(response, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
			return
		}

		name := strings.TrimPrefix(path.Clean(request.URL.Path), "/")
		if name == "." || name == "" {
			name = "index.html"
		}
		if !fs.ValidPath(name) {
			http.NotFound(response, request)
			return
		}
		if name == "api" || strings.HasPrefix(name, "api/") || request.URL.Path == "/api" || strings.HasPrefix(request.URL.Path, "/api/") {
			http.NotFound(response, request)
			return
		}

		contents, err := fs.ReadFile(assets, name)
		if err != nil {
			if name != "index.html" && !acceptsHTML(request.Header.Get("Accept")) {
				http.NotFound(response, request)
				return
			}
			name = "index.html"
			contents, err = fs.ReadFile(assets, name)
			if err != nil {
				http.Error(response, uiMissingMessage, http.StatusServiceUnavailable)
				return
			}
		}

		if contentType := mime.TypeByExtension(path.Ext(name)); contentType != "" {
			response.Header().Set("Content-Type", contentType)
		}
		http.ServeContent(response, request, name, time.Time{}, bytes.NewReader(contents))
	})
}

func acceptsHTML(header string) bool {
	for _, value := range strings.Split(header, ",") {
		mediaType, parameters, err := mime.ParseMediaType(strings.TrimSpace(value))
		if err != nil || mediaType != "text/html" {
			continue
		}

		quality := 1.0
		if raw, ok := parameters["q"]; ok {
			quality, err = strconv.ParseFloat(raw, 64)
			if err != nil {
				continue
			}
		}
		if quality > 0 && quality <= 1 {
			return true
		}
	}
	return false
}

func (s *Server) URL() string {
	return s.url
}

// Serve は listener が止まるまで返らない。
//
// 呼び出し側の context では停止せず、アプリケーションが定めた停止順序に従う。
func (s *Server) Serve() error {
	return serveResult(s.http.Serve(s.listener))
}

func serveResult(err error) error {
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}
