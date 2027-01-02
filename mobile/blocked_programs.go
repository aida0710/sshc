package mobile

import (
	"encoding/json"
	"sync"
	"time"

	"sshc/internal/remoteengine"
	"sshc/internal/terminal"
)

// blockedPrograms carries the engine's terminal.BlockedProgramChange to the Android service. It belongs to the process,
// not to one engine: what an engine says while stopping (its sessions no longer wait) still has to arrive, and the
// thread that waits here does not have to be told about the next engine.
var blockedPrograms = newBlockedProgramQueue()

// blockedProgram は、セッションの待ちの変化と、そのセッションを動かしているエンジンである。
type blockedProgram struct {
	// runTarget は、リモートセッションである。このアプリのエンジンなら空。
	runTarget remoteengine.RunTarget
	change    terminal.BlockedProgramChange
}

func (p blockedProgram) isAboutSameSession(other blockedProgram) bool {
	return p.runTarget.ID == other.runTarget.ID && p.change.SessionID == other.change.SessionID
}

// blockedProgramQueue lets the engine go on without waiting for Java, so add only queues. A newer change of a session
// replaces one not taken yet, which keeps the queue to one change per session.
type blockedProgramQueue struct {
	mutex   sync.Mutex
	ready   *sync.Cond
	pending []blockedProgram
}

func newBlockedProgramQueue() *blockedProgramQueue {
	queue := &blockedProgramQueue{}
	queue.ready = sync.NewCond(&queue.mutex)
	return queue
}

func (q *blockedProgramQueue) add(program blockedProgram) {
	q.mutex.Lock()
	defer q.mutex.Unlock()
	defer q.ready.Signal()
	for index := range q.pending {
		if q.pending[index].isAboutSameSession(program) {
			q.pending[index] = program
			return
		}
	}
	q.pending = append(q.pending, program)
}

// take waits for the next change.
func (q *blockedProgramQueue) take() blockedProgram {
	q.mutex.Lock()
	defer q.mutex.Unlock()
	for len(q.pending) == 0 {
		q.ready.Wait()
	}
	program := q.pending[0]
	q.pending = q.pending[1:]
	return program
}

// blockedProgramChangeJSON is what NextBlockedProgramChange returns to Java.
type blockedProgramChangeJSON struct {
	// RunTarget は、セッションを動かしているリモートセッションの ID で、RunTargetAlias はその接続名である。どちらも、この
	// アプリのエンジンなら空。通知の tag には ID を使う。接続名が変わっても、同じセッションの通知を取り下げられる。
	RunTarget      string `json:"runTarget"`
	RunTargetAlias string `json:"runTargetAlias"`
	SessionID      string `json:"sessionId"`
	SessionAlias   string `json:"sessionAlias"`
	SessionTitle   string `json:"sessionTitle"`
	Blocked        bool   `json:"blocked"`
	// ChangedAt は、待ちが始まった時刻である。同じセッションの新しい待ちを、もう知っている待ちと見分ける。待ちが
	// 終わったときは空。
	ChangedAt string `json:"changedAt"`
	// Kind is what the program waits for (permission, question, auth), or "".
	Kind string `json:"kind"`
	// Said is what the program said about it (its message, or its title when it
	// sent none), as the session list shows it.
	Said string `json:"said"`
}

func encodeBlockedProgram(program blockedProgram) string {
	change := program.change
	encoded := blockedProgramChangeJSON{
		RunTarget: program.runTarget.ID, RunTargetAlias: program.runTarget.Alias, SessionID: change.SessionID, SessionAlias: change.SessionAlias, SessionTitle: change.SessionTitle,
	}
	if status := change.Status; status != nil {
		encoded.Blocked = true
		encoded.ChangedAt = status.ChangedAt.UTC().Format(time.RFC3339Nano)
		encoded.Kind = string(status.Kind)
		encoded.Said = status.Message
		if encoded.Said == "" {
			encoded.Said = status.Title
		}
	}
	// Strings alone cannot fail to encode.
	body, _ := json.Marshal(encoded)
	return string(body)
}

// NextBlockedProgramChange waits until a session's program starts or stops waiting for the person, and returns that as
// JSON (blockedProgramChangeJSON).
//
// Android calls this over and over on one thread of its own, for as long as the process lives. A blocking call keeps
// the boundary to strings; a callback would need an interface across it.
func NextBlockedProgramChange() string {
	return encodeBlockedProgram(blockedPrograms.take())
}
