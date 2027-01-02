package remoteengine

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"time"

	"sshc/internal/terminal"
)

// WaitingProgramWatch は、実行先のセッションでプログラムがユーザーを待っていることを、画面を通さずに知るためのもので
// ある。スマートフォンのアプリが裏にいるあいだは画面の JavaScript が止まるので、Android のアプリだけが使う。
//
// 見るのは、このエンジンが動いているあいだに画面が一度つないだ実行先だけである。自分からは、使ったことの無い実行先へ
// 接続しない。SSH の接続は取り次ぎと同じ1本を使う。接続は非対話なので、パスワードやホスト鍵の確認を求めない。
type WaitingProgramWatch struct {
	// Changed は、alias の実行先のセッションのプログラムが、待ち始めたか待たなくなったことを受け取る。待たずに返る。
	Changed func(alias string, change terminal.BlockedProgramChange)
	// NetworkFailure は、SSH の接続の失敗が、回線か接続先の不在によるものかを返す。時間が経てばつながりうる。
	NetworkFailure func(error) bool
	// Network は、このマシンの回線について OS が言うことである。
	Network *terminal.NetworkWatch
}

const waitingProgramsPath = "/api/v1/terminal/waiting-programs"

// waitingProgramsRetryInterval は、届かない実行先や、Vault がロックされている実行先に、次に尋ねるまでの間隔である。
// 尋ねるたびに SSH の接続を試すことがあり、電池を使う。回線が変わったときと、画面がその実行先へ届いたときは、これを
// 待たない。
const waitingProgramsRetryInterval = 5 * time.Minute

// sessionIDPattern は、受け取るセッションの ID の形である。ID は通知の tag になるので、実行先が答えた文字をそのまま
// 通さない（Android の NativeBridge.validNotificationTag より狭くする）。
var sessionIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

// errUnreadableWaitingPrograms は、実行先の答えが、待っているプログラムの一覧として読めなかったことを表す。
var errUnreadableWaitingPrograms = errors.New("the remote engine's waiting programs could not be read")

// waitingProgramsWire は、/api/v1/terminal/waiting-programs の答えのうち、使うものである。
type waitingProgramsWire struct {
	Revision string               `json:"revision"`
	Programs []waitingProgramWire `json:"programs"`
}

type waitingProgramWire struct {
	SessionID    string `json:"sessionId"`
	SessionAlias string `json:"sessionAlias"`
	SessionTitle string `json:"sessionTitle"`
	Status       struct {
		Kind      terminal.ProgramStatusKind `json:"kind"`
		Title     string                     `json:"title"`
		Message   string                     `json:"message"`
		ChangedAt time.Time                  `json:"changedAt"`
	} `json:"status"`
}

func (w waitingProgramWire) change() terminal.BlockedProgramChange {
	return terminal.BlockedProgramChange{
		SessionID: w.SessionID, SessionAlias: w.SessionAlias, SessionTitle: w.SessionTitle,
		Status: &terminal.ProgramStatus{
			State: terminal.ProgramStatusBlocked, Kind: w.Status.Kind, Title: w.Status.Title, Message: w.Status.Message, ChangedAt: w.Status.ChangedAt,
		},
	}
}

// waitingProgramWatcher は、実行先ひとつの、待っているプログラムを見続ける。
type waitingProgramWatcher struct {
	// name は、実行先の今の接続名である。見ているあいだに変わる。
	name  *hostName
	watch WaitingProgramWatch
	// ask は、after のあとに変わった一覧を返す。変わらないあいだ、実行先が答えを待たせる。
	ask           func(ctx context.Context, after string) (waitingProgramsWire, error)
	retryInterval time.Duration
	// reached は、認証情報を受け取ったか、実行先の Vault のロックを解いたことを伝える。
	reached <-chan struct{}

	revision string
	// waiting は、知らせた待ちを、セッションの ID から引く。
	waiting map[string]reportedWait
}

// reportedWait は、知らせた待ち1つである。
type reportedWait struct {
	// alias は、知らせたときの接続名である。受け手は接続名とセッションの ID で待ちを見分けるので、終わったことも同じ
	// 接続名で知らせる。
	alias string
	began time.Time
}

// run は、ctx が終わるまで見続ける。終わるときは、知らせた待ちが終わったと知らせる。もう見ていない実行先の通知を
// 残さない。
func (w *waitingProgramWatcher) run(ctx context.Context) {
	defer w.accept(waitingProgramsWire{})
	answered := false
	for ctx.Err() == nil {
		available, networkChanged := w.watch.Network.State()
		if !available {
			w.pause(ctx, networkChanged, nil)
			continue
		}
		list, err := w.askWhile(ctx, networkChanged)
		switch {
		case err == nil:
			answered = true
			w.revision = list.Revision
			w.accept(list)
			// 自分で接続したときの知らせが残っていると、次に届かなくなったとき、待たずに1回多く尋ねる。
			select {
			case <-w.reached:
			default:
			}
		case errors.Is(err, errNetworkChanged):
		case answered:
			// ここまで届いていた接続が切れただけなら、つなぎ直せば続けられる。
			answered = false
		case w.needsPerson(err):
			w.pause(ctx, nil, nil)
		default:
			w.pauseFor(ctx, networkChanged)
		}
	}
}

// errNetworkChanged は、答えを待つあいだに回線が変わったことを表す。前の回線の接続はもう届かないかもしれない。
var errNetworkChanged = errors.New("the network changed while waiting for an answer")

// askWhile は、回線が変わるまで答えを待つ。
func (w *waitingProgramWatcher) askWhile(ctx context.Context, networkChanged <-chan struct{}) (waitingProgramsWire, error) {
	asking, stopAsking := context.WithCancelCause(ctx)
	defer stopAsking(nil)
	stopWatching := make(chan struct{})
	defer close(stopWatching)
	go func() {
		select {
		case <-networkChanged:
			stopAsking(errNetworkChanged)
		case <-stopWatching:
		}
	}()
	list, err := w.ask(asking, w.revision)
	if err != nil && errors.Is(context.Cause(asking), errNetworkChanged) {
		return waitingProgramsWire{}, errNetworkChanged
	}
	return list, err
}

func (w *waitingProgramWatcher) pauseFor(ctx context.Context, networkChanged <-chan struct{}) {
	retry := time.NewTimer(w.retryInterval)
	defer retry.Stop()
	w.pause(ctx, networkChanged, retry.C)
}

// pause は、次に尋ねるときが来るまで待つ。画面がこの実行先へ届いたら、いつでも尋ね直す。
func (w *waitingProgramWatcher) pause(ctx context.Context, networkChanged <-chan struct{}, retry <-chan time.Time) {
	select {
	case <-ctx.Done():
	case <-w.reached:
	case <-networkChanged:
	case <-retry:
	}
}

// needsPerson は、時間が経っても同じ失敗になり、ユーザーが画面で操作するまで尋ね直しても仕方がないかを返す。保存して
// いないパスワード、変わったホスト鍵、互換の番号の違うエンジンがそれである。画面が同じ失敗をユーザーに見せているので、
// ここからは何も出さない。
func (w *waitingProgramWatcher) needsPerson(err error) bool {
	var connection *ConnectError
	if errors.As(err, &connection) {
		return !w.watch.NetworkFailure(connection.Err)
	}
	var incompatible *IncompatibleEngineError
	return errors.As(err, &incompatible)
}

// accept は、前に知らせた待ちと list を比べ、始まった待ちと終わった待ちを知らせる。
func (w *waitingProgramWatcher) accept(list waitingProgramsWire) {
	alias := w.name.current()
	listed := map[string]reportedWait{}
	for _, program := range list.Programs {
		if !sessionIDPattern.MatchString(program.SessionID) {
			continue
		}
		known, waits := w.waiting[program.SessionID]
		if waits && known.began.Equal(program.Status.ChangedAt) {
			listed[program.SessionID] = known
			continue
		}
		if waits && known.alias != alias {
			w.reportEnd(program.SessionID, known)
		}
		listed[program.SessionID] = reportedWait{alias: alias, began: program.Status.ChangedAt}
		w.watch.Changed(alias, program.change())
	}
	for id, known := range w.waiting {
		if _, waits := listed[id]; !waits {
			w.reportEnd(id, known)
		}
	}
	w.waiting = listed
}

func (w *waitingProgramWatcher) reportEnd(sessionID string, known reportedWait) {
	w.watch.Changed(known.alias, terminal.BlockedProgramChange{SessionID: sessionID})
}

// watchWaitingPrograms は、target の engine の待っているプログラムを見始める。engine を閉じると終わる。
func (m *Manager) watchWaitingPrograms(target *remoteHost, engine *remoteEngine) {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	if m.closed {
		return
	}
	watcher := &waitingProgramWatcher{
		name: &target.name, watch: *m.options.WaitingPrograms, retryInterval: m.waitingProgramsRetryInterval, reached: engine.reached,
		ask: func(ctx context.Context, after string) (waitingProgramsWire, error) {
			return m.askWaitingPrograms(ctx, engine, after)
		},
	}
	m.watching.Go(func() { watcher.run(engine.lifetime) })
}

// askWaitingPrograms は、待たせる答えを、実行先のエンジンが答え終えるまで待つ。実行先は、slowForwardedAnswerLimit より
// 前に、変わっていなくても答える。
func (m *Manager) askWaitingPrograms(ctx context.Context, engine *remoteEngine, after string) (waitingProgramsWire, error) {
	call := APICall{Method: http.MethodGet, Path: waitingProgramsPath, RawQuery: url.Values{"after": {after}}.Encode()}
	var list waitingProgramsWire
	var readErr error
	err := m.exchange(ctx, engine, exchangeOf{call: call, answerLimit: m.slowAnswerLimit}, func(response *http.Response) {
		defer func() { _ = response.Body.Close() }()
		if response.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(response.Body, maxCalledAnswer)).Decode(&list) != nil {
			readErr = errUnreadableWaitingPrograms
		}
	})
	return list, errors.Join(err, readErr)
}
