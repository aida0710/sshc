package sshclient

import (
	"context"
	"sync"
	"time"

	"sshc/internal/terminal"
)

// 接続先（Linux）の前面のプログラムを読み、一覧とペインの名前に使う（terminal.ForegroundReporter）。読むのは、
// 同じ接続の SFTP で /proc の数個のファイルである（remote_foreground_read.go）。名前を決める側（一覧の求めと、
// ターミナルの出力の処理）を接続先との往復で待たせないよう、前に読んだ値を返し、古くなっていたら裏で読み直す。

// remoteForegroundRefresh は、読んだ値を使い続ける長さである。画面はセッションの一覧を2秒ごとに読む
// （web/src/terminal/sessions.ts の sessionListPollIntervalMs）ので、それより短くしても名前は早く変わらない。
const remoteForegroundRefresh = 2 * time.Second

// remoteFrontReading は、接続先の前面を1回読んだ結果である。
type remoteFrontReading struct {
	program terminal.ForegroundProgram
	// start は、前面のグループの先頭のプロセスの開始の値（/proc/<pid>/stat の starttime）である。番号が使い回され
	// ても、別のプロセスと見分ける。
	start string
}

// remoteFront は、前面のプロセスを見分けるキーである。
type remoteFront struct {
	group int
	start string
}

// remoteForeground は、接続先の前面を最後に読んだ値を持ち、読み直しを1つずつ行う。
type remoteForeground struct {
	mutex   sync.Mutex
	latest  terminal.ForegroundProgram
	known   bool
	reading bool
	// front は最後に読んだ前面のプロセス、frontSeen はそれを初めて見た時刻である。接続先の時計とこのマシンの時計は
	// 合っているとは限らないので、動き始めてからの長さは、このマシンで見た時刻から数える。
	front     remoteFront
	frontSeen time.Time
	// home は、接続先のユーザーのホームフォルダである。読み直しの中で一度だけ読み、一覧の求めにも答える（HomeDirectory）。
	home string
}

// knownHome は、接続先のホームフォルダを返す。まだ読んでいなければ ""。
func (f *remoteForeground) knownHome() string {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	return f.home
}

// homeOr は、接続先のホームフォルダを返す。まだ読んでいなければ read で読み、覚える。読み直しの中で呼ぶので、
// read は1つずつ走る。
func (f *remoteForeground) homeOr(read func() string) string {
	if home := f.knownHome(); home != "" {
		return home
	}
	home := read()
	f.mutex.Lock()
	defer f.mutex.Unlock()
	f.home = home
	return home
}

// current は、前に読んだ値を返す。古ければ、read で裏で読み直す。
func (f *remoteForeground) current(read func(context.Context) (remoteFrontReading, bool)) (terminal.ForegroundProgram, bool) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	if !f.reading && time.Since(f.latest.ObservedAt) >= remoteForegroundRefresh {
		f.reading = true
		go f.refresh(read)
	}
	return f.latest, f.known
}

// refresh は、接続先の前面を読み直す。読み始めた時刻を、読んだ状態の時刻にする。読んでいるあいだに届いたタイトルの
// 送り主を、この値で決めてしまわないためである。
func (f *remoteForeground) refresh(read func(context.Context) (remoteFrontReading, bool)) {
	ctx, cancel := context.WithTimeout(context.Background(), foregroundProbeLimit)
	defer cancel()
	observed := time.Now()
	reading, known := read(ctx)
	f.mutex.Lock()
	defer f.mutex.Unlock()
	f.reading, f.known = false, known
	program := reading.program
	program.ObservedAt = observed
	if known {
		if front := (remoteFront{group: program.Group, start: reading.start}); front != f.front {
			f.front, f.frontSeen = front, observed
		}
		program.Running = observed.Sub(f.frontSeen)
	}
	f.latest = program
}

// ForegroundProgram は、接続先の対話のシェルの前面にいるプログラムを返す。terminal.ForegroundReporter を満たす。
// 接続先が Linux でない、対話のシェルを決められない、SFTP を断られた、のどれかなら false を返す。
func (s *Session) ForegroundProgram() (terminal.ForegroundProgram, bool) {
	return s.foreground.current(s.readForeground)
}

// readForeground は、接続先の前面を1回読む。対話のシェルの特定は、Claude Code を探す側と分け合う。
func (s *Session) readForeground(ctx context.Context) (remoteFrontReading, bool) {
	shell, err := s.claudeCode.InteractiveShell(ctx)
	if err != nil {
		return remoteFrontReading{}, false
	}
	client, err := s.remoteSFTP()
	if err != nil {
		return remoteFrontReading{}, false
	}
	home := s.foreground.homeOr(func() string {
		// SFTP のサーバーは、ログインしたユーザーのホームフォルダで始まる。
		directory, _ := client.Getwd(ctx)
		return directory
	})
	return readRemoteFront(client, shell, home)
}

// HomeDirectory は、接続先のユーザーのホームフォルダを返す。前面を読むまでは ""。terminal.HomeDirectoryReporter を
// 満たし、画面に出す作業フォルダを ~ で始めるのに使う。
func (s *Session) HomeDirectory() string {
	return s.foreground.knownHome()
}
