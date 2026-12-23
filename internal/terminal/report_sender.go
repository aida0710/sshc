package terminal

import "time"

// reportSenderUnresolved は、報告を送ったのがシェルかプログラムかが、まだ分からないことを表す。SSH の接続先の前面は
// 裏で読み直すので、報告が届いたときに手元にあるのは、それより前の状態である。
const reportSenderUnresolved = -1

// reportSender は、ターミナルに届いた報告（名前、プログラムの状態）を送ったのが、シェルかプログラムかである。
type reportSender struct {
	// group は、報告が届いたときに前面で走っていたプロセスグループである。シェル自身が送ったときは 0、まだ分からない
	// ときは reportSenderUnresolved。
	group int
	// receivedAt は、報告が届いた時刻である。
	receivedAt time.Time
}

// receive は、at に届いた報告の送り主を、前面のプログラム program から決める。known は、program が分かったかである。
//
// 前の報告を送ったプログラムが、読んである前面にまだいるなら、続けてそのプログラムが送ったと見る。SSH の接続先では、
// 報告が届くたびに、前面を読み直すまで送り主が分からなくなるのを防ぐ。
func (r *reportSender) receive(program ForegroundProgram, known bool, at time.Time) {
	r.receivedAt = at
	if r.group > 0 && known && !program.AtPrompt && program.Group == r.group {
		return
	}
	r.group = reportSenderUnresolved
	r.resolve(program, known)
}

// resolve は、まだ分からない送り主を、報告が届いたあとに読んだ前面の状態から決める。
func (r *reportSender) resolve(program ForegroundProgram, known bool) {
	if r.group != reportSenderUnresolved || !known || program.ObservedAt.Before(r.receivedAt) {
		return
	}
	r.group = 0
	if !program.AtPrompt {
		r.group = program.Group
	}
}

// hasReturned は、報告を送ったプログラムが終わり、シェルが前面に戻ったかを返す。シェル自身が送った報告では、いつも
// false である。
func (r *reportSender) hasReturned(program ForegroundProgram, known bool) bool {
	return r.group > 0 && known && program.AtPrompt && !program.ObservedAt.Before(r.receivedAt)
}
