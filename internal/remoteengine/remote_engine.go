package remoteengine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"sync"
	"time"

	"sshc/internal/handoff"
)

var (
	// ErrNotRunning は、接続先で sshc のエンジンが動いていないことを表す。
	ErrNotRunning = errors.New("the sshc engine on the remote host is not running")
	// ErrUnproven は、接続先のエンジンが handoff のシークレットを持つことを示せなかったことを表す。
	ErrUnproven = errors.New("the remote engine could not prove that it owns its handoff")
)

// Compatibility は、実行先とのやり取りの互換の番号である。handoff の
// runTargetCompatibility に書き、接続先の番号がこれと同じなら、sshc のバージョンが
// 違っても実行先として使う。画面は接続先のエンジンの API をそのまま使うためである。
//
// 取り次ぐ API（httpserver の registerRemoteEngineRoutes と forwardedRoutes が接続先へ渡す
// 要求と答え）、handoff と /cli/ の手順、ターミナルの入出力のストリームの形を、古い相手と
// 通じない形に変えたときに 1 つ上げる。
//
// 5 は、取り次ぐ API を、設定・キー設定・スニペット・同期・更新・About・背景の画像・Vault のマスターパスワードの
// 変更まで広げ、画面をまるごと実行先のものにした番号である（4 は、接続先の管理・鍵・Vault・VPN・診断・History・
// SFTP まで）。画面はそれらの答えを自分の版の形で確かめるので、4 までの相手の答えが通るとは限らない。
// 6 は、設定のプリセットのターミナルに conversationView（Claude Code の表示）を足した番号である。5 までの相手は、
// この項目のある設定を断る。
// 7 は、Claude Code の会話の答え（/terminal/sessions/{id}/conversation）から model・effort・permissionMode を外し、
// cursor と queued と images を足し、設定のプリセットに項目（ターミナルの conversationBackground と conversationTint、
// 見た目の remoteSessionIndicator、さし色の名前）を足した番号である。
// 8 は、会話の答えの道具の呼び出しの question を questions（問いの並び）に替え、model・effort を
// 足し、チャットから送る画像を受け取る操作（/terminal/sessions/{id}/conversation/images の POST）を足した番号である。
// 9 は、設定のプリセットのターミナルに、チャットの見た目の項目（conversationFontSize、conversationWidth、
// conversationFont、conversationSpacing）を足し、会話の答えから model・effort を除いた番号である。8 までの相手は、
// この項目のある設定を断る。
// 10 は、設定のプリセットのターミナルに、背景の項目（conversationBackgroundImage、conversationBackgroundColor、
// 見た目の backgroundColor）と、チャットの操作の項目（conversationEnterSends、conversationAutoLoadEarlier）を
// 足した番号である。9 までの相手は、この項目のある設定を断る。
// 11 は、取り次ぐ API とプリセットに次の項目を足した番号である。10 までの相手は、これらの項目のある答えと設定と
// キーバーの並びを断る。本文の無い開き直しの要求（/terminal/restore の POST）は、11 の相手が断る。
//   - セッションの一覧の答え: プログラムの状態の changedAt、closed、mainProgramStatus
//   - 閉じたセッションを取り消す操作（/terminal/sessions/{id}/close と undo-close の POST）
//   - セッションの名前（presentation）: program、directory、titleSource の program
//   - 開き直しの申し出（/terminal/restore の GET）のセッションの program と、開き直す要求の本文（startPrograms）
//   - 設定のプリセットのターミナル: undoCloseSeconds、preferGeneratedTitle、programBackground、programBackgroundHeader、
//     restartPrograms
//   - 設定のプリセットの interface: localhostLinkForwarding、reopenKeyboardOnReturn、openKeyboardManually、
//     ジョイスティックの繰り返し（joystickRepeatDelayMilliseconds、joystickVerticalRepeatsPerSecond、
//     joystickHorizontalRepeatsPerSecond）
//   - キーバーに置けるキー: Shift、ArrowJoystick
//   - キー設定のプリセットの操作: navigateBack、navigateForward、undoCloseSession
//
// 12 は、セッションの一覧の答えのセッションの名前（presentation）に homeDirectory を足した番号である。画面は、コマンド
// のカードの作業フォルダをこのホームで ~ から出す。11 までの相手は、この項目のある答えを断る。
//
// 13 は、設定と metadata に次の項目を足した番号である。12 までの相手は、これらの項目のある設定と metadata を断る。
//   - ターミナルと接続先の見た目（appearance）: lightPalette、fontFamily、カーソル（cursorStyle、cursorBlink、cursorInactiveStyle、cursorWidth、
//     cursorColor）、選択範囲の色（selectionBackground、selectionForeground）、文字の太さ（fontWeight、fontWeightBold）、
//     boldInBrightColors、minimumContrastRatio、lineHeight、letterSpacing、padding、backgroundFit、backgroundPosition
//   - metadata: ユーザーが作ったターミナルの配色（terminalPalettes）と、それを保存する操作
//     （/metadata/terminal-palettes の PUT）
//   - ターミナル: wordSeparators、scrollSensitivity、scrollOnInput、macOptionIsMeta、altClickMovesCursor、scrollbar、
//     smoothScroll、inactivePaneOpacity
//
// 14 は、接続先と設定の保存に次の項目を足した番号である。13 までの相手は、これらの項目のある要求を断る。
//   - 接続先の基本設定の保存（PATCH）: VPN プロファイルの名前（vpn）、経由する接続先（proxyJump）
//   - 接続先の作成: VPN プロファイルの名前（vpn）
//   - 設定・グループの名前の変更と削除・基本設定の保存: 行き先が変わる割り当ての確認への答え（authenticationRoutes）。
//     答えが無ければ、authentication_routes_changed と行き先の一覧で断る
//   - 設定のプリセットの見た目（appearance）: 画面のフォント（font）
//
// 15 は、削除の取り消しを足した番号である。14 までの相手は、取り消しの操作を持たず、14 までの画面は、
// 次の項目のある答えを断る。
//   - 削除を取り消す操作（/history/undo の POST）
//   - 保存の答え（SaveResult）と、鍵をごみ箱へ移した答え: 取り消せる秒数（undoSeconds）
//
// 16 は、ターミナルのセッションと SFTP の接続の試行の答えに、変わったホスト鍵の中身（hostKeyChange）を足した
// 番号である。15 までの相手は、この項目のある答えを断る。
//
// 17 は、次の項目を足した番号である。16 までの相手は、これらの項目のある設定と要求を断る。
//   - 設定のプリセットの画面の設定（interface）: PC 向けの表示（desktopOptimization）
//   - 接続先の作成と履歴からの復元: 行き先が変わる割り当ての確認への答え（authenticationRoutes）。答えが無ければ、
//     authentication_routes_changed と行き先の一覧で断る
//
// 18 は、設定のプリセットの次の項目を変えた番号である。17 までの相手は、足した項目のある設定を断り、除いた項目のある
// 設定を送る。
//   - キー設定のプリセットの操作: nextWaitingSession を足した
//   - 画面の設定（interface）: PC 向けの表示（desktopOptimization）を除いた
//   - ターミナル: 中のプログラムに伝える名前（terminalIdentity）を足した
//
// 18 は、ユーザーを待っているプログラムの一覧（/terminal/waiting-programs の GET）を足した番号でもある。
//
// 上げたリリースでは、実行先の sshc も更新が要る（docs/releasing.md）。
// 0 は、番号を書かない古い sshc の handoff を読んだときの値なので使わない。
//
// 更新の確認は、更新先のタグのこのファイルから、下の宣言の行をそのままの形で読む
// （releasecheck.RunTargetCompatibilitySource）。ファイルの場所と行の形を変えない。
const Compatibility = 18

// IncompatibleEngineError は、接続先の sshc の互換の番号がこのマシンと違うことを表す。
// 番号を書かない古い sshc も含む。Local と Remote は、それぞれの sshc のバージョンである。
// RemoteCompatibility は接続先の互換の番号で、番号を書かない古い sshc では 0 である。このマシンの番号
// （Compatibility）より大きければ、古いのはこのマシンである。
type IncompatibleEngineError struct {
	Local, Remote       string
	RemoteCompatibility int
}

func (e *IncompatibleEngineError) Error() string {
	return fmt.Sprintf("the remote engine runs sshc %s, which is not compatible with this engine's sshc %s", e.Remote, e.Local)
}

// remoteSession は、接続先のエンジンの API を使うための認証情報である。CLI と同じく
// /cli/session で受け取る。transport は、この認証情報を受け取ったエンジンへだけ接続する。
type remoteSession struct {
	engineIdentity
	transport linkTransport
	cookie    string
	csrf      string
}

func (s *remoteSession) origin() string { return "http://" + loopbackHost(s.port) }

func (s *remoteSession) client() *http.Client {
	return &http.Client{
		Transport: s.transport,
		// 接続先のエンジンは redirect を返さない。返されても、シークレットや cookie を付けたまま
		// 別の場所へ送らない。
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

// newSessionTransport は、identity のエンジンへだけ接続する Transport を返す。新しく開く
// TCP の接続ごとに、認証情報を送る前に相手の身元を確かめる。
func newSessionTransport(link *hostLink, identity engineIdentity) linkTransport {
	return linkTransport{link: link, Transport: &http.Transport{
		// 宛先は接続先から見た 127.0.0.1:<identity.port> だけである。要求の URL が別の
		// ポートを指していても、そこへは開かない。
		DialContext: func(ctx context.Context, _, address string) (net.Conn, error) {
			if address != loopbackHost(identity.port) {
				return nil, &dialFailure{err: fmt.Errorf("unexpected address %s", address)}
			}
			return link.dialProven(ctx, identity)
		},
		DisableCompression: true,
	}}
}

// remoteEngine は、実行先に足した接続先のエンジンひとつである。
type remoteEngine struct {
	// id は RunTarget.ID である。足している途中のものには、足すときに使う ID を付けてある。
	id           string
	link         *hostLink
	localVersion string
	// sessionLimit は、/cli/session の答えを待つ上限（sessionAnswerLimit）である。試験だけが短くする。
	sessionLimit time.Duration
	// attaching は、同時に来た要求に、ひとつの認証情報の受け取りを待たせる。
	attaching sharedAttempt[*remoteSession]
	// lifetime は、close で終わる。
	lifetime    context.Context
	endLifetime context.CancelFunc
	// reached は、接続先のエンジンに届いた（認証情報を受け取ったか、Vault のロックを解いた）ことを1つ溜める。
	reached chan struct{}
	// whenFirstReached は、最初に届いたときに一度だけ呼ぶ。nil なら何もしない。
	whenFirstReached func()
	firstReached     sync.Once

	mutex   sync.Mutex
	session *remoteSession
	// generation は、認証情報を捨てるたびに増える。捨てたあとに終わった受け取りを持たない。
	generation uint64
}

func newRemoteEngine(link *hostLink, localVersion string, sessionLimit time.Duration) *remoteEngine {
	lifetime, endLifetime := context.WithCancel(context.Background())
	engine := &remoteEngine{
		link: link, localVersion: localVersion, sessionLimit: sessionLimit,
		lifetime: lifetime, endLifetime: endLifetime, reached: make(chan struct{}, 1),
	}
	link.whenEnded(engine.closeIdleConnections)
	return engine
}

// attached は、接続先のエンジンの認証情報を今持っているかを答える。受け取りには行かない。
func (e *remoteEngine) attached() bool {
	e.mutex.Lock()
	defer e.mutex.Unlock()
	return e.session != nil
}

// current は、使える認証情報を返す。まだ無ければ、接続先で handoff を読んで受け取る。
//
// 受け取りはロックの外で行い、そのあいだに来た要求は同じ受け取りを待つ。
func (e *remoteEngine) current(ctx context.Context) (*remoteSession, error) {
	e.mutex.Lock()
	session, generation := e.session, e.generation
	e.mutex.Unlock()
	if session != nil {
		return session, nil
	}
	return e.attaching.do(ctx, e.attachLimit(), func(ctx context.Context) (*remoteSession, error) {
		session, err := e.attach(ctx)
		if err != nil {
			return nil, err
		}
		e.keep(session, generation)
		e.noteReached()
		return session, nil
	})
}

// keep は、受け取った認証情報を持つ。受け取りのあいだに捨てられていれば（generation が進んでいれば）持たない。
func (e *remoteEngine) keep(session *remoteSession, generation uint64) {
	e.mutex.Lock()
	defer e.mutex.Unlock()
	if e.generation == generation {
		e.session = session
	}
}

func (e *remoteEngine) noteReached() {
	select {
	case e.reached <- struct{}{}:
	default:
	}
	if e.whenFirstReached != nil {
		e.firstReached.Do(e.whenFirstReached)
	}
}

// attachLimit は、認証情報の受け取りひとつの上限である。SSH の接続を待ち、handoff を読み、
// /cli/session の答えを受け取るまでの、各段の上限の和にする。
func (e *remoteEngine) attachLimit() time.Duration {
	return e.link.limits.attempt + handoffLimit + e.sessionLimit
}

// forget は、断られた認証情報を捨てる。次の要求で受け取り直す。
func (e *remoteEngine) forget(stale *remoteSession) {
	e.mutex.Lock()
	defer e.mutex.Unlock()
	if e.session == stale {
		e.session = nil
		e.generation++
		stale.transport.CloseIdleConnections()
	}
}

// forgetAny は、持っている認証情報を捨てる。エンジンを止めたり起動し直したりしたあとに使う。
func (e *remoteEngine) forgetAny() {
	e.mutex.Lock()
	defer e.mutex.Unlock()
	if e.session != nil {
		e.session.transport.CloseIdleConnections()
		e.session = nil
	}
	e.generation++
}

// closeIdleConnections は、待機中の HTTP の接続を捨てる。SSH の接続が終わると、その上の
// 接続は使えない。残すと次の要求がそれを使って失敗する。
func (e *remoteEngine) closeIdleConnections() {
	e.mutex.Lock()
	defer e.mutex.Unlock()
	if e.session != nil {
		e.session.transport.CloseIdleConnections()
	}
}

// attach は、接続先の handoff を読み、相手がそのシークレットを持つエンジンかを確かめてから、
// API の認証情報を受け取る。手順はこのマシンの sshc CLI と同じで、確かめるのは
// newSessionTransport が開く接続ごとである。
func (e *remoteEngine) attach(ctx context.Context) (*remoteSession, error) {
	identity, err := readIdentity(ctx, e.link)
	if err != nil {
		return nil, err
	}
	if identity.compatibility != Compatibility {
		return nil, &IncompatibleEngineError{Local: e.localVersion, Remote: identity.version, RemoteCompatibility: identity.compatibility}
	}
	session := &remoteSession{engineIdentity: identity, transport: newSessionTransport(e.link, identity)}
	if err := e.openSession(ctx, session); err != nil {
		session.transport.CloseIdleConnections()
		var connectErr *ConnectError
		if isDialFailure(err) && !errors.Is(err, ErrUnproven) && !errors.As(err, &connectErr) {
			// handoff は残っているが、そのポートで誰も待ち受けていない。
			return nil, fmt.Errorf("%w: %v", ErrNotRunning, err)
		}
		return nil, err
	}
	return session, nil
}

// openSession は、handoff のシークレットと引き換えに、API の cookie と CSRF のトークンを受け取る。
func (e *remoteEngine) openSession(ctx context.Context, session *remoteSession) error {
	ctx, cancel := context.WithTimeout(ctx, e.sessionLimit)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, session.origin()+handoff.SessionPath, nil)
	if err != nil {
		return err
	}
	request.Header.Set(handoff.HeaderName, session.secret)
	response, err := session.client().Do(request)
	if err != nil {
		return err
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("%w: session refused with status %d", ErrUnproven, response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxRemoteAnswer))
	if err != nil {
		return err
	}
	credentials, err := handoff.ReadSessionAnswer(body, response.Cookies())
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUnproven, err)
	}
	session.cookie, session.csrf = credentials.Cookie, credentials.CSRF
	return nil
}

// sessionAnswerLimit は、接続先のエンジンが /cli/session に答え終えるまでの上限である。新しい
// TCP の接続なら身元の確かめ（proofLimit）を含むので、答えそのものにも同じだけ待つ。
const sessionAnswerLimit = 2 * proofLimit

// maxRemoteAnswer は、接続先のエンジンの /cli/ の答えを読む上限である。答えは短い JSON だけである。
const maxRemoteAnswer = 64 << 10

// Status は、接続先のエンジンの状態である。
type Status struct {
	Version      string `json:"version"`
	Vault        bool   `json:"vault"`
	Unlocked     bool   `json:"unlocked"`
	Passwordless bool   `json:"passwordless"`
	Sessions     int    `json:"sessions"`
}

// status は、接続先のエンジンに状態を尋ねる。sshc status と同じ問い合わせである。
// 接続先のエンジンが起動し直して前のポートで身元を示せなければ、handoff を読み直して
// 一度だけ尋ね直す。
func (e *remoteEngine) status(ctx context.Context) (Status, error) {
	for attempt := 0; ; attempt++ {
		session, err := e.current(ctx)
		if err != nil {
			return Status{}, err
		}
		request, err := http.NewRequestWithContext(ctx, http.MethodGet, session.origin()+handoff.StatusPath, nil)
		if err != nil {
			return Status{}, err
		}
		request.Header.Set(handoff.HeaderName, session.secret)
		response, err := session.client().Do(request)
		if err != nil {
			if isDialFailure(err) {
				e.forget(session)
				if attempt == 0 {
					continue
				}
			}
			return Status{}, err
		}
		return e.readStatus(session, response)
	}
}

func (e *remoteEngine) readStatus(session *remoteSession, response *http.Response) (Status, error) {
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode == http.StatusUnauthorized {
		// 接続先のエンジンが起動し直してシークレットが変わった。次に受け取り直す。
		e.forget(session)
		return Status{}, ErrNotRunning
	}
	if response.StatusCode != http.StatusOK {
		return Status{}, fmt.Errorf("remote status answered %d", response.StatusCode)
	}
	// 接続先は別のバージョンの sshc でありうるので、知らない項目は読み飛ばす。
	var wire handoff.EngineStatusWire
	if err := json.NewDecoder(io.LimitReader(response.Body, maxRemoteAnswer)).Decode(&wire); err != nil {
		return Status{}, err
	}
	answer, err := wire.Status()
	if err != nil {
		return Status{}, err
	}
	return Status{Version: answer.Version, Vault: answer.Vault, Unlocked: answer.Unlocked, Passwordless: answer.Passwordless, Sessions: answer.Sessions}, nil
}

func (e *remoteEngine) close() {
	e.endLifetime()
	e.forgetAny()
}
