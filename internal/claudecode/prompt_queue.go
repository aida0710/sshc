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

// promptQueue は、記録の行から組み立てた、Claude Code の順番待ちの発言である。
//
// 記録の出し入れは、実物の順番待ちと対にならないことがある。Claude Code は順番待ちを持ったまま終わっても取り消しを
// 書かず、dequeue はどの発言を取ったかを書かない。そのため、取られた発言の行（送った時刻を持つ）と、入力欄から
// 直接送った発言の行で、実物に合わせ直す。
type promptQueue struct {
	// waiting は、順番を待っている発言である。Claude Code が差し込んだ知らせも、出し入れを数えるために持つ。
	waiting []queuedPrompt
	// dequeued は、直前の dequeue で先頭から外した発言である。取られた発言の行が来たら、外す相手が合っていたかを確かめる。
	dequeued *queuedPrompt
}

// change は、順番待ちの発言の出し入れ1つを当てる。enqueue は終わりに足し、dequeue は先頭を取り出し、remove は
// 同じ文のものを外す（作業の途中で Claude Code が読んだとき）。popAll は、ユーザーが順番待ちを入力欄に戻したときで、
// ユーザーの発言を全部外す。知らない操作は何もしない。
func (q *promptQueue) change(operation string, prompt queuedPrompt) {
	switch operation {
	case "enqueue":
		q.waiting = append(q.waiting, prompt)
		// 出し入れの一部を読めなかった記録でも、溜まり続けないようにする。
		if len(q.waiting) > maximumQueuedPrompts {
			q.waiting = q.waiting[1:]
		}
	case "dequeue":
		q.dequeued = nil
		if len(q.waiting) > 0 {
			dequeued := q.waiting[0]
			q.dequeued = &dequeued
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

// takePromptSentAt は、sentAt に送った発言を Claude Code が順番待ちから取ったことを当てる。
//
// 順番待ちは送った順に取られ、順番待ちに入る時刻は送った時刻より前にならない。そこで、sentAt より前に入った発言は、
// 終わった Claude Code が残したものとして外す。直前の dequeue が外したのがその残りだったなら、取られた発言はまだ
// 先頭に残っているので、それも外す。
func (q *promptQueue) takePromptSentAt(sentAt time.Time) {
	dequeued := q.dequeued
	q.dequeued = nil
	q.waiting = slices.DeleteFunc(q.waiting, func(waiting queuedPrompt) bool { return waiting.enqueuedBefore(sentAt) })
	if dequeued != nil && dequeued.enqueuedBefore(sentAt) && len(q.waiting) > 0 {
		q.waiting = q.waiting[1:]
	}
}

// clear は、順番待ちを空にする。入力欄の発言をそのまま受け取った行で呼ぶ。Claude Code が作業しているあいだに送った
// 発言は順番待ちに入るので、そのまま受け取ったときは順番待ちを持っていない、という前提に立つ。
func (q *promptQueue) clear() {
	q.waiting = nil
	q.dequeued = nil
}

// humanPrompts は、順番を待っている発言のうち、ユーザーが送ったものを返す。
func (q *promptQueue) humanPrompts() []string {
	prompts := []string{}
	for _, waiting := range q.waiting {
		if isHumanPrompt(waiting.content) {
			prompts = append(prompts, bounded(strings.TrimSpace(waiting.content), maximumQueuedPromptBytes))
		}
	}
	return prompts
}

// isHumanPrompt は、順番待ちの文が、ユーザーの送った発言かを返す。空の文と、Claude Code が差し込んだ知らせは違う。
func isHumanPrompt(content string) bool {
	text := strings.TrimSpace(content)
	return text != "" && !insertedByClaudeCode.MatchString(text)
}
