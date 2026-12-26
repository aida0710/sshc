package terminal

import (
	"fmt"
	"time"
)

// セッションのログは、ターミナルに出たものを文字でファイルへ書き続ける（internal/sessionlog）。書くのは、
// 接続が使える状態になったあとの出力だけである。SSH のセッションでは、シェル自身の出力だけを書く
// （ShellOutput）。認証の問いと、そこへ打った答えは書かない。

// OutputLog は、セッションのターミナルに出たものを残す（internal/sessionlog.Log）。どのメソッドもすぐ戻り、
// 書き込みはログが自分で行う。
type OutputLog interface {
	Write(output []byte)
	Resize(size Size)
	// Note は、セッションに何かが起きた時刻を伝える行を書く。
	Note(text string)
	// Hide は、これからログが書くものに、シークレットの値を出さないようにする。
	Hide(secrets []string)
	// Close は、残りを書いてログを閉じる。
	Close()
}

// LogTarget は、ログを開く対象のセッションである（Registry.OpenLog）。
type LogTarget struct {
	ID   string
	Kind Kind
	// Alias は接続名である。接続名なしで開いたセッションでは行き先が入る。ローカルのシェルでは空。
	Alias   string
	Started time.Time
	Size    Size
}

const (
	logConnectedNote    = "接続しました。"
	logShellOpenedNote  = "ローカルシェルを開きました。"
	logReconnectedNote  = "再接続しました。"
	logDisconnectedNote = "接続が切断されました。"
	logEndedNote        = "セッションが終了しました。"
	// 次のエンジンは、別のファイルに続きを書く。
	logHandedOverNote   = "sshcエンジンを起動し直すので、このファイルはここまでです。シェルは続いています。"
	logNotContinuedNote = "sshcエンジンを起動し直すので、ログはここまでです。ログに出さないシークレットの値を次のsshcエンジンに渡さないので、続きは保存しません。シェルは続いています。"
	logContinuedNote    = "sshcエンジンを起動し直しました。続きを保存します。"
)

// logOpenFailedNotice は、ファイルを作れなかったので、このセッションのログを残さないことを、ターミナルで伝える。
const logOpenFailedNotice = "\r\n[sshc] セッションのログを開けませんでした（%v）。このセッションのログは保存しません。\r\n"

// openLog は、設定がログを残すと決めているセッションについて、ログを開く。started は、そのログに書き始める時刻である。
func (s *Session) openLog(open func(LogTarget) (OutputLog, error), started time.Time) {
	if open == nil {
		return
	}
	log, err := open(LogTarget{ID: s.id, Kind: s.kind, Alias: s.alias, Started: started, Size: s.size})
	if err != nil {
		s.publish([]byte(fmt.Sprintf(logOpenFailedNotice, err)))
		return
	}
	s.log = log
}

// startLog は、セッションの世代 generation として使えるようになった process の出力を、セッションのログで
// 追い始める。process がシェル自身の出力を渡せる（SSH のセッション）なら、ログに入るのはそれだけで、使える
// ようになる前にシェルが書いたものから始まる。渡せない（ローカルのシェル。除くべき認証が無い）なら、出力した
// ものすべてが入る。
func (s *Session) startLog(process Process, generation uint64) {
	s.mutex.Lock()
	log := s.log
	if log == nil || s.generation != generation {
		s.mutex.Unlock()
		return
	}
	note := logConnectedNote
	switch {
	case s.logConnectedBefore:
		note = logReconnectedNote
	case s.kind == KindShell:
		note = logShellOpenedNote
	}
	s.logConnectedBefore = true
	shell, watchable := process.(ShellOutput)
	if !watchable {
		s.logPumpGeneration = generation
	}
	s.mutex.Unlock()
	log.Note(note)
	if !watchable {
		return
	}
	stop := shell.WatchShellOutput(log.Write)
	s.mutex.Lock()
	if s.generation != generation {
		s.mutex.Unlock()
		stop()
		return
	}
	s.stopLogWatch = stop
	s.mutex.Unlock()
}

// continueLog は、前のエンジンから引き継いだシェルの出力を、新しいログで追い始める。
func (s *Session) continueLog() {
	s.mutex.Lock()
	log := s.log
	s.logConnectedBefore = true
	s.logPumpGeneration = s.generation
	s.mutex.Unlock()
	if log != nil {
		log.Note(logContinuedNote)
	}
}

// logPumpOutput は、世代 generation の process の出力をログに書く。ログがその process の出力そのものを
// 追っているあいだだけ書く（startLog）。
func (s *Session) logPumpOutput(generation uint64, output []byte) {
	s.mutex.Lock()
	log := s.log
	following := s.logPumpGeneration == generation
	s.mutex.Unlock()
	if log != nil && following {
		log.Write(output)
	}
}

// endLogOfProcess は、終わった process を追うのをやめる。つながっていた SSH の接続が切れたときは、そのことを
// ログに書く。
func (s *Session) endLogOfProcess(connected bool) {
	s.mutex.Lock()
	log, stop := s.log, s.stopLogWatch
	connected = connected && s.kind == KindSSH
	s.stopLogWatch = nil
	s.logPumpGeneration = 0
	s.mutex.Unlock()
	if stop != nil {
		stop()
	}
	if log != nil && connected {
		log.Note(logDisconnectedNote)
	}
}

// hideInLog は、sshc がシェルに打ち込むシークレットの値を、セッションのログに出さないようにする。シェルは打ち込まれた
// ものを映すことがある。
func (s *Session) hideInLog(secrets []string) {
	s.mutex.Lock()
	log := s.log
	hides := log != nil && len(secrets) > 0
	s.logHidesSecrets = s.logHidesSecrets || hides
	s.mutex.Unlock()
	if hides {
		log.Hide(secrets)
	}
}

// HideInLog は、シークレットの値をセッションのログに出さないようにする。ターミナルに打ち込むコマンド（シークレット変数を
// 持つクイックコマンド）は、シェルが映す。
func (s *Session) HideInLog(secrets []string) { s.hideInLog(secrets) }

// takeLogLocked は、セッションが終わるときに、閉じるログを1度だけ渡す。呼び出し側が mutex を持ち、mutex を
// 放してからログを閉じる。閉じるときに、画面の残りをディスクに書くためである。
func (s *Session) takeLogLocked() (OutputLog, func()) {
	log, stop := s.log, s.stopLogWatch
	s.log, s.stopLogWatch = nil, nil
	return log, stop
}

// endedLog は、閉じるログと、最後に書く行である。log と stopWatch は nil でもよい。
type endedLog struct {
	log       OutputLog
	stopWatch func()
	note      string
}

// closeLog は、最後の行を書いてログを閉じる。
func closeLog(ended endedLog) {
	if ended.stopWatch != nil {
		ended.stopWatch()
	}
	if ended.log != nil {
		ended.log.Note(ended.note)
		ended.log.Close()
	}
}
