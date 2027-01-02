package remoteengine

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/netip"
	"slices"
	"sync"
	"time"
)

var (
	// ErrClosed は、エンジンが止まりかけていて、接続先を開けないことを表す。
	ErrClosed = errors.New("the engine is stopping")
	// ErrNotAdded は、実行先に足していない接続先を指したことを表す。
	ErrNotAdded = errors.New("the remote engine has not been added")
)

// ConnectError は、接続先への SSH の接続ができなかったことを表す。Err が理由である。
type ConnectError struct {
	Err error
	// Waited は、接続を試し始めてから失敗するまでの時間である。応答しない接続先では、待った上限になる。
	Waited time.Duration
}

func (e *ConnectError) Error() string { return "connect to the remote host: " + e.Err.Error() }
func (e *ConnectError) Unwrap() error { return e.Err }

// ManagerOptions は、Manager が要るものである。
type ManagerOptions struct {
	// Connect は、alias へ非対話の SSH の接続を開く。
	Connect func(ctx context.Context, alias string) (Link, error)
	Store   *Store
	// LocalVersion は、このマシンの sshc のバージョンである。互換でない実行先を断るときに
	// 添える。使えるかどうかは、バージョンではなく Compatibility で決める。
	LocalVersion string
	// PeerMayBelongToAnotherUser は、TCP の接続が、このマシンの別の OS ユーザーのもの
	// かもしれないかを返す。nil なら確かめない。
	PeerMayBelongToAnotherUser func(client, server netip.AddrPort) bool
	// Logger は、接続先への SSH の接続の試みと結果を書く。nil なら書かない。
	Logger *slog.Logger
	// WaitingPrograms は、実行先のセッションでユーザーを待っているプログラムを受け取る。nil なら見ない。
	WaitingPrograms *WaitingProgramWatch
}

// remoteHost は、接続先ひとつについてこのエンジンが持つものである。SSH の接続はひとつで、
// 別タブの中継と、実行先としての取り次ぎが共有する。
type remoteHost struct {
	// name は、この接続先の今の接続名である。接続名を変えると替わる（moveHost）ので、接続し直すときも、覚えるときも、
	// 始めたときの名前ではなくこれを読む。
	name   hostName
	link   *hostLink
	relay  *relay
	engine *remoteEngine
	// adding は、この接続先を足している途中の AddEngine の数である。並んで走る追加のうち先に失敗したものが、
	// ほかの追加の使っている SSH の接続を閉じないために数える。
	adding int
}

// Manager は、接続先のエンジンへの中継と取り次ぎを持つ。寿命はこのマシンのエンジンと同じである。
type Manager struct {
	options ManagerOptions
	// answerLimit は forwardedAnswerLimit である。試験だけが短くする。
	answerLimit time.Duration
	// slowAnswerLimit は slowForwardedAnswerLimit である。試験だけが短くする。
	slowAnswerLimit time.Duration
	// linkLimits は、接続先ごとの SSH の接続の待ち時間、sessionLimit は sessionAnswerLimit である。試験だけが短くする。
	linkLimits   linkLimits
	sessionLimit time.Duration
	// waitingProgramsRetryInterval は、同じ名前の定数である。試験だけが短くする。
	waitingProgramsRetryInterval time.Duration

	mutex sync.Mutex
	// hosts は、今の接続名から接続先を引く。
	hosts  map[string]*remoteHost
	closed bool
	// actions は、実行先の ID から引く、最後に始めた操作の記録である。SSH の接続を閉じても残し、
	// 終わった操作の出力も読めるようにする。
	actions map[string]*actionLog
	// actionContext は、走っている操作の寿命である。Close が stopActions で取り消す。
	actionContext  context.Context
	stopActions    context.CancelFunc
	actionsRunning sync.WaitGroup
	// watching は、待っているプログラムを見ている実行先を数える。
	watching sync.WaitGroup
}

func NewManager(options ManagerOptions) *Manager {
	actionContext, stopActions := context.WithCancel(context.Background())
	return &Manager{
		options: options, answerLimit: forwardedAnswerLimit, slowAnswerLimit: slowForwardedAnswerLimit, sessionLimit: sessionAnswerLimit,
		linkLimits:                   linkLimits{attempt: linkAttemptLimit, lateAnswer: lateAnswerLimit, response: linkResponseLimit},
		waitingProgramsRetryInterval: waitingProgramsRetryInterval,
		hosts:                        map[string]*remoteHost{}, actions: map[string]*actionLog{},
		actionContext: actionContext, stopActions: stopActions,
	}
}

// host は alias の remoteHost を返す。無ければ作る。mutex を持って呼ぶ。
func (m *Manager) host(alias string) *remoteHost {
	target := m.hosts[alias]
	if target == nil {
		target = &remoteHost{}
		target.name.set(alias)
		target.link = newHostLink(func(ctx context.Context) (Link, error) {
			return m.connect(ctx, target.name.current())
		}, m.linkLimits)
		m.hosts[alias] = target
	}
	return target
}

// connect は、alias へ SSH の接続を開き、試みと結果をログに書く。接続先が応答しないとき、
// 画面に出る一行だけでは、いつ何回試してどれだけ待ったかが分からないからである。
func (m *Manager) connect(ctx context.Context, alias string) (Link, error) {
	started := time.Now()
	link, err := m.options.Connect(ctx, alias)
	if m.options.Logger == nil {
		return link, err
	}
	elapsed := time.Since(started).Round(time.Millisecond)
	if err != nil {
		m.options.Logger.Warn("could not connect to the remote host", "alias", alias, "elapsed", elapsed, "error", err)
	} else {
		m.options.Logger.Info("connected to the remote host", "alias", alias, "elapsed", elapsed)
	}
	return link, err
}

// 実行先に足したエンジンへの操作は、どれも RunTarget.ID（引数の runTarget）で実行先を指す。

// Engines は、実行先に足したエンジンを、足した順に返す。
func (m *Manager) Engines() ([]Engine, error) {
	return m.options.Store.Engines()
}

// listed は、一覧から runTarget を引く。無ければ ErrNotAdded を返す。今の接続名を読んでから使うまでに接続名が変わらない
// よう、mutex を持って呼ぶ。
func (m *Manager) listed(runTarget string) (Engine, error) {
	engines, err := m.options.Store.Engines()
	if err != nil {
		return Engine{}, err
	}
	index := slices.IndexFunc(engines, func(engine Engine) bool { return engine.ID == runTarget })
	if index < 0 {
		return Engine{}, ErrNotAdded
	}
	return engines[index], nil
}

// ChooseScreenPreset は、runTarget で画面が読むプリセットを presetID にする。
func (m *Manager) ChooseScreenPreset(runTarget, presetID string) error {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	engine, err := m.listed(runTarget)
	if err != nil {
		return err
	}
	return m.options.Store.ChooseScreenPreset(engine.Alias, presetID)
}

// Connected は、runTarget へ、SSH の接続と接続先のエンジンの認証情報の両方を今持っているかを
// 答える。持っていれば、取り次ぎは接続し直しも認証もせずに届く。接続はしない。
func (m *Manager) Connected(runTarget string) bool {
	m.mutex.Lock()
	engineListed, err := m.listed(runTarget)
	target := m.hosts[engineListed.Alias]
	if err != nil || target == nil || target.engine == nil {
		m.mutex.Unlock()
		return false
	}
	link, engine := target.link, target.engine
	m.mutex.Unlock()
	return link.connected() && engine.attached()
}

// DialRunTargetLoopback は、実行先 runTarget の 127.0.0.1:port へ、取り次ぎに使う SSH の接続の上で
// TCP を開く。実行先のセッションのポート転送を、このマシンの待ち受けからつなぐのに使う。
// SSH の接続が切れていれば接続し直す。
func (m *Manager) DialRunTargetLoopback(ctx context.Context, runTarget string, port int) (net.Conn, error) {
	engine, err := m.engine(runTarget)
	if err != nil {
		return nil, err
	}
	return engine.link.dialLoopback(ctx, port)
}

// AddEngine は、alias で動いているエンジンを実行先に足す。足す前に、接続できること、
// 接続先のエンジンが動いていることを確かめる。互換でないエンジンも足す。
// 画面から更新できるのは、実行先に足したエンジンだけだからである。
func (m *Manager) AddEngine(ctx context.Context, alias string) (RunTarget, error) {
	target, engine, err := m.startAdding(alias)
	if err != nil {
		return RunTarget{}, err
	}
	defer m.finishAdding(target)
	var incompatible *IncompatibleEngineError
	if _, err := engine.current(ctx); err != nil && !errors.As(err, &incompatible) {
		return RunTarget{}, err
	}
	// 接続を待つあいだに接続名が変わっていれば、新しい名前で足す。mutex を持つのは、読んだ名前が、足す前に
	// 変わらないようにするためである。
	m.mutex.Lock()
	defer m.mutex.Unlock()
	added := RunTarget{ID: engine.id, Alias: target.name.current()}
	return added, m.options.Store.AddEngine(added)
}

// startAdding は、alias を足し始め、使う remoteHost と remoteEngine を返す。終わったら finishAdding を呼ぶ。
func (m *Manager) startAdding(alias string) (*remoteHost, *remoteEngine, error) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	runTarget, err := m.runTargetToAdd(alias)
	if err != nil {
		return nil, nil, err
	}
	target, err := m.hostWithEngine(runTarget)
	if err != nil {
		return nil, nil, err
	}
	target.adding++
	return target, target.engine, nil
}

// runTargetToAdd は、alias を足すときに使う実行先を返す。並んで走る追加には、先に始めたものと同じ ID を使わせる。mutex を
// 持って呼ぶ。
func (m *Manager) runTargetToAdd(alias string) (RunTarget, error) {
	if target := m.hosts[alias]; target != nil && target.adding > 0 && target.engine != nil {
		return RunTarget{ID: target.engine.id, Alias: alias}, nil
	}
	return m.options.Store.RunTargetFor(alias)
}

// finishAdding は、足せなかった接続先の SSH の接続を閉じる。持ち続けると、ユーザーが接続先の設定を直して足し直しても、
// 直す前の設定で開いた接続を使い、同じ失敗を繰り返す。
//
// 前から足してある接続先は、足し直しに失敗しても閉じない。その接続の上のセッションを切らないためである。足してあるかを
// 読めないときも閉じない。
func (m *Manager) finishAdding(target *remoteHost) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	alias := target.name.current()
	target.adding--
	if target.adding > 0 || m.hosts[alias] != target || target.engine == nil {
		return
	}
	if _, err := m.listed(target.engine.id); !errors.Is(err, ErrNotAdded) {
		return
	}
	m.releaseEngine(alias, target)
}

// RemoveEngine は、実行先からエンジンを外す。接続先のエンジンとそのターミナルは止めない。
// 別タブの中継が使っていなければ、SSH の接続も閉じる。
func (m *Manager) RemoveEngine(runTarget string) error {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	engine, err := m.listed(runTarget)
	if errors.Is(err, ErrNotAdded) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := m.options.Store.RemoveEngine(engine.Alias); err != nil {
		return err
	}
	if target := m.hosts[engine.Alias]; target != nil {
		m.releaseEngine(engine.Alias, target)
	}
	return nil
}

// releaseEngine は、実行先としての取り次ぎをやめる。別タブの中継が使っていなければ、SSH の接続も閉じる。
// mutex を持って呼ぶ。
func (m *Manager) releaseEngine(alias string, target *remoteHost) {
	if target.engine == nil {
		return
	}
	target.engine.close()
	target.engine = nil
	if target.relay == nil {
		target.link.close()
		delete(m.hosts, alias)
	}
}

// EngineStatus は、実行先に足したエンジンの状態を尋ねる。
func (m *Manager) EngineStatus(ctx context.Context, runTarget string) (Status, error) {
	engine, err := m.engine(runTarget)
	if err != nil {
		return Status{}, err
	}
	return engine.status(ctx)
}

// engine は、実行先に足した runTarget の remoteEngine を返す。無ければ作る。一覧を読むのと作るのを1つの mutex の中で
// 行い、あいだに接続名が変わって、前の名前の SSH の接続をもう1本開かないようにする。
func (m *Manager) engine(runTarget string) (*remoteEngine, error) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	listed, err := m.listed(runTarget)
	if err != nil {
		return nil, err
	}
	target, err := m.hostWithEngine(listed.RunTarget)
	if err != nil {
		return nil, err
	}
	return target.engine, nil
}

// hostWithEngine は、runTarget の remoteEngine を持つ remoteHost を返す。無ければ作る。このマシンのエンジンが
// 起動し直したあとは、保存した一覧から作り直す。mutex を持って呼ぶ。
//
// 同じ接続名で別の ID のものを持っていれば、閉じて作り直す。中断した接続名の変更を History で完了すると、持っている接続は
// 前の接続名のまま残るので、その名前で足した別の接続先に使うと、前の接続先のマシンを操作する。
func (m *Manager) hostWithEngine(runTarget RunTarget) (*remoteHost, error) {
	if m.closed {
		return nil, ErrClosed
	}
	if held := m.hosts[runTarget.Alias]; held != nil && held.engine != nil && held.engine.id != runTarget.ID {
		m.closeHost(runTarget.Alias)
	}
	target := m.host(runTarget.Alias)
	if target.engine == nil {
		engine := newRemoteEngine(target.link, m.options.LocalVersion, m.sessionLimit)
		engine.id = runTarget.ID
		if m.options.WaitingPrograms != nil {
			engine.whenFirstReached = func() { m.watchWaitingPrograms(target, engine) }
		}
		target.engine = engine
	}
	return target, nil
}

// Open は、alias で動いているエンジンの入口の URL を 1 件発行させ、このマシンの中継を
// 通して開ける URL にして返す。中継がまだ無ければ待ち受けを始める。
//
// 開くたびに、接続先で入口の URL を発行させ直す。URL は一度しか使えず、接続先の
// エンジンが起動し直していればポートも変わっているからである。
//
// 入口の発行は SSH で接続先へ行くので、mutex の外で行う。持ったままだと、接続先が
// 応答しないあいだ、ほかの接続先の要求もエンジンの停止も待たされる。
func (m *Manager) Open(ctx context.Context, alias string) (string, error) {
	m.mutex.Lock()
	if m.closed {
		m.mutex.Unlock()
		return "", ErrClosed
	}
	target := m.host(alias)
	m.mutex.Unlock()

	opened, remote, err := m.issueEntrance(ctx, target.link)

	m.mutex.Lock()
	defer m.mutex.Unlock()
	alias = target.name.current()
	if m.closed || m.hosts[alias] != target {
		// 発行を待つあいだに、エンジンが止まりかけたか、接続先が外された。
		return "", ErrClosed
	}
	if target.relay == nil {
		target.relay = newRelay(target.link)
	}
	if err != nil {
		m.dropIdleRelay(alias, target)
		return "", err
	}
	target.relay.setRemote(remote)
	if !target.relay.listening() {
		if err := m.listen(alias, target.relay); err != nil {
			m.dropIdleRelay(alias, target)
			return "", err
		}
	}
	return opened.at(target.relay.localPort), nil
}

// dropIdleRelay は、まだ待ち受けていない中継を捨てる。実行先としても使っていなければ、
// SSH の接続も閉じる。mutex を持って呼ぶ。
func (m *Manager) dropIdleRelay(alias string, target *remoteHost) {
	if target.relay.listening() {
		return
	}
	target.relay.close()
	target.relay = nil
	if target.engine == nil {
		target.link.close()
		delete(m.hosts, alias)
	}
}

// issueEntrance は、接続先で入口の URL を 1 件発行させ、その URL のエンジンの身元を
// handoff から読む。
func (m *Manager) issueEntrance(ctx context.Context, link *hostLink) (entrance, engineIdentity, error) {
	live, err := link.live(ctx)
	if err != nil {
		return entrance{}, engineIdentity{}, err
	}
	result, err := live.Run(ctx, RunRequest{Command: EntranceCommand, Limit: EntranceLimit})
	switch {
	case err != nil:
		return entrance{}, engineIdentity{}, err
	case result.ExitCode == notInstalledExit:
		return entrance{}, engineIdentity{}, ErrNotInstalled
	case result.ExitCode != 0:
		return entrance{}, engineIdentity{}, ErrNoEntrance
	}
	opened, err := parseEntrance(result.Stdout)
	if err != nil {
		return entrance{}, engineIdentity{}, err
	}
	// sshc open はエンジンを起こしてから URL を返すので、handoff は同じポートを指す。
	// 違えば、URL を発行したエンジンの身元を確かめられない。
	remote, err := readIdentity(ctx, link)
	if err != nil {
		return entrance{}, engineIdentity{}, err
	}
	if remote.port != opened.port {
		return entrance{}, engineIdentity{}, fmt.Errorf("%w: the UI URL is on port %d but the handoff names port %d", ErrUnproven, opened.port, remote.port)
	}
	// URL を返す前に、接続先のエンジンへ届き、身元を示せるかを一度確かめる。SSH サーバーが
	// TCP を開かない設定だと、URL を開いたブラウザが理由の分からない 502 を受け取るだけになる。
	probe, err := link.dialProven(ctx, remote)
	switch {
	case errors.Is(err, ErrUnproven):
		return entrance{}, engineIdentity{}, err
	case err != nil:
		return entrance{}, engineIdentity{}, fmt.Errorf("%w: %v", ErrForwardingRefused, err)
	}
	_ = probe.Close()
	return opened, remote, nil
}

// listen は、alias の中継を、前に使ったポートで待ち受ける。そのポートが塞がっていれば
// 別のポートを選んで覚え直す。
func (m *Manager) listen(alias string, target *relay) error {
	saved, found, err := m.options.Store.Port(alias)
	if err != nil {
		return err
	}
	listener, port, err := listenLoopback(saved)
	if err != nil && found {
		listener, port, err = listenLoopback(0)
	}
	if err != nil {
		return err
	}
	if err := m.options.Store.Remember(alias, port); err != nil {
		_ = listener.Close()
		return err
	}
	target.serve(sameUserListener{
		Listener: listener, mayBelongToAnotherUser: m.options.PeerMayBelongToAnotherUser,
	}, port)
	return nil
}

// Close は、すべての中継と取り次ぎを閉じ、走っている操作を止めて終わるまで待つ。
// 以後の要求は ErrClosed で断る。
func (m *Manager) Close() {
	// 操作を先に取り消す。SSH の接続を先に閉じると、操作は止められた理由ではなく
	// 接続の失敗で終わったと記録される。
	m.stopActions()
	m.closeHosts()
	m.actionsRunning.Wait()
	m.watching.Wait()
}

func (m *Manager) closeHosts() {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	m.closed = true
	for alias := range m.hosts {
		m.closeHost(alias)
	}
}

// closeHost は、alias の中継と取り次ぎと SSH の接続を閉じ、手放す。持っていなければ何もしない。mutex を持って呼ぶ。
func (m *Manager) closeHost(alias string) {
	target := m.hosts[alias]
	if target == nil {
		return
	}
	if target.relay != nil {
		target.relay.close()
	}
	if target.engine != nil {
		target.engine.close()
	}
	target.link.close()
	delete(m.hosts, alias)
}
