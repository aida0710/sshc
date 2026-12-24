package claudecode

import (
	"slices"
	"strings"
	"time"
)

// queuedPrompt は、順番を待っている発言1つである。
type queuedPrompt struct {
	content string
	// enqueuedAt は、Claude Code が順番待ちに入れた時刻である。行が時刻を書いていなければゼロ値。
	enqueuedAt time.Time
}

// enqueuedBefore は、この発言を順番待ちに入れたのが sentAt より前かを返す。時刻が分からなければ false。
func (p queuedPrompt) enqueuedBefore(sentAt time.Time) bool {
	return !p.enqueuedAt.IsZero() && p.enqueuedAt.Before(sentAt)
}

// maximumEnqueueDelay は、発言を送ってから、Claude Code が順番待ちに入れた行を書くまでの長さの上限である。
// 記録で見た最長は 95 ミリ秒で、次に送った発言と取り違えない長さにする。
const maximumEnqueueDelay = time.Second

// promptQueue は、記録の行から組み立てた、Claude Code の順番待ちの発言である。
//
// 記録の出し入れは、実物の順番待ちと対にならない。Claude Code は順番待ちを持ったまま終わっても取り消しを書かず、
// dequeue はどの発言を取ったかを書かず、入れた順に取るとも限らない（定期実行の発言を先に取る）。remove の文は、
// 入れたときの文と違うことがある。そのため、取られた発言の行（送った時刻を持つ）、作業の途中で読んだ発言の行
// （順番待ちに入れた時刻を持つ）、入力欄から直接送った発言の行を証拠にして外す。
type promptQueue struct {
	// waiting は、順番を待っている発言である。Claude Code が差し込んだ知らせも、出し入れを数えるために持つ。
	waiting []queuedPrompt
	// undecidedDequeues は、dequeue の行を読んだが、どの発言が取られたかをまだ決めていない数である。取られた発言の行が
	// 続けばその発言を外し、続かなければ先頭を外す。
	undecidedDequeues int
}

// change は、順番待ちの発言の出し入れ1つを当てる。enqueue は終わりに足し、remove は同じ文のものを外す（作業の途中で
// Claude Code が読んだとき）。popAll は、ユーザーが順番待ちを入力欄に戻したときで、ユーザーの発言を全部外す。
// 知らない操作は何もしない。
func (q *promptQueue) change(operation string, prompt queuedPrompt) {
	if operation == "dequeue" {
		q.undecidedDequeues++
		return
	}
	q.takeFrontForUndecidedDequeues()
	switch operation {
	case "enqueue":
		q.waiting = append(q.waiting, prompt)
		// 出し入れの一部を読めなかった記録でも、溜まり続けないようにする。
		if len(q.waiting) > maximumQueuedPrompts {
			q.waiting = q.waiting[1:]
		}
	case "remove":
		index := slices.IndexFunc(q.waiting, func(waiting queuedPrompt) bool { return waiting.content == prompt.content })
		if index >= 0 {
			q.waiting = slices.Delete(q.waiting, index, index+1)
		}
	case "popAll":
		q.waiting = slices.DeleteFunc(q.waiting, func(waiting queuedPrompt) bool { return isHumanPrompt(waiting.content) })
	}
}

// takeFrontForUndecidedDequeues は、どの発言を取ったかの行が続かなかった dequeue の分だけ、先頭を外す。送った時刻を
// 書かないバージョンの記録と、発言の行を残さない取り出し（スラッシュコマンドなど）がこれに当たる。
func (q *promptQueue) takeFrontForUndecidedDequeues() {
	taken := min(q.undecidedDequeues, len(q.waiting))
	q.waiting = q.waiting[taken:]
	q.undecidedDequeues = 0
}

// takePromptSentAt は、sentAt に送った発言を Claude Code が順番待ちから取ったことを当てる。その発言は、sentAt の
// すぐあとに順番待ちに入っている。
//
// byUser は、ユーザーが送った発言かである。ユーザーの発言は送った順に取られるので、sentAt より前に入った発言は、
// 終わった Claude Code が残したものとして外す。Claude Code が差し込んだ発言は、先に待っている発言を残して取られる。
func (q *promptQueue) takePromptSentAt(sentAt time.Time, byUser bool) {
	if byUser {
		q.waiting = slices.DeleteFunc(q.waiting, func(waiting queuedPrompt) bool { return waiting.enqueuedBefore(sentAt) })
	}
	index := slices.IndexFunc(q.waiting, func(waiting queuedPrompt) bool {
		return !waiting.enqueuedAt.IsZero() && !waiting.enqueuedAt.Before(sentAt) && waiting.enqueuedAt.Sub(sentAt) <= maximumEnqueueDelay
	})
	if index >= 0 {
		q.waiting = slices.Delete(q.waiting, index, index+1)
	}
	// 取られた発言が読んだ範囲に無くても、この行に当たる dequeue で別の発言を外さない。
	q.undecidedDequeues = max(q.undecidedDequeues-1, 0)
}

// takePromptWithText は、直前の dequeue で取られたのが、文 text の発言だったことを当てる。送った時刻を書かない
// バージョンの発言の行で呼ぶ。dequeue を読んでいないか、同じ文の発言が無ければ、何もしない。
func (q *promptQueue) takePromptWithText(text string) {
	if q.undecidedDequeues == 0 {
		return
	}
	index := slices.IndexFunc(q.waiting, func(waiting queuedPrompt) bool { return waiting.content == text })
	if index < 0 {
		return
	}
	q.waiting = slices.Delete(q.waiting, index, index+1)
	q.undecidedDequeues--
}

// takePromptEnqueuedAt は、enqueuedAt に順番待ちに入った発言を、Claude Code が作業の途中で読んだことを当てる。
func (q *promptQueue) takePromptEnqueuedAt(enqueuedAt time.Time) {
	if enqueuedAt.IsZero() {
		return
	}
	index := slices.IndexFunc(q.waiting, func(waiting queuedPrompt) bool { return waiting.enqueuedAt.Equal(enqueuedAt) })
	if index >= 0 {
		q.waiting = slices.Delete(q.waiting, index, index+1)
	}
}

// clear は、順番待ちを空にする。入力欄の発言をそのまま受け取った行で呼ぶ。Claude Code が作業しているあいだに送った
// 発言は順番待ちに入るので、そのまま受け取ったときは順番待ちを持っていない、という前提に立つ。
func (q *promptQueue) clear() {
	q.waiting = nil
	q.undecidedDequeues = 0
}

// humanPrompts は、順番を待っている発言のうち、ユーザーが送ったものを返す。
func (q *promptQueue) humanPrompts() []string {
	q.takeFrontForUndecidedDequeues()
	prompts := []string{}
	for _, waiting := range q.waiting {
		if isHumanPrompt(waiting.content) {
			prompts = append(prompts, bounded(promptText(waiting.content), maximumQueuedPromptBytes))
		}
	}
	return prompts
}

// isHumanPrompt は、記録の文 content が、ユーザーの送った発言かを返す。空の文と、Claude Code が差し込んだ知らせは違う。
// 貼り付けた文が知らせと同じ字で始まることがあるので、貼り付けのタグを外す前の文で決める。
func isHumanPrompt(content string) bool {
	text := strings.TrimSpace(content)
	return text != "" && !insertedByClaudeCode.MatchString(text)
}
