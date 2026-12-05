package terminal_test

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"testing"
	"time"

	"sshc/internal/claudecode"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

const (
	// conversationNoticeLimit は、会話の知らせを待つ上限である。エンジンは記録を 1.5 秒ごとに探し直すので、それより
	// 十分長くする。
	conversationNoticeLimit = 10 * time.Second
	// quietConversationWait は、知らせが来ないことを確かめるあいだ待つ長さである。記録の確かめ（0.25 秒ごと）が
	// 何回も回る長さにする。
	quietConversationWait = time.Second
	// claudeCodeProcessID は、見立ての Claude Code のプロセスの番号である。記録の sessions/<番号>.json の名前になる。
	claudeCodeProcessID = 4242
	claudeCodeSessionID = "0f0e0d0c-1111-2222-3333-444455556666"
)

// claudeCodeShell は、前面で Claude Code が動いているかを答えられる接続である。run を呼ぶまでは、Claude Code は
// いないと答える。最後に探されたときの context を覚える。
type claudeCodeShell struct {
	*fakeProcess
	configDirectory string
	mutex           sync.Mutex
	running         bool
	searchedWith    context.Context
}

func (p *claudeCodeShell) ForegroundClaudeCode(ctx context.Context) (claudecode.Foreground, error) {
	p.mutex.Lock()
	running := p.running
	p.searchedWith = ctx
	p.mutex.Unlock()
	if !running {
		return claudecode.Foreground{}, claudecode.ErrNoTranscript
	}
	transcript, err := claudecode.FindTranscript(claudecode.LocalFiles{}, p.configDirectory, claudecode.RunningProcess{ID: claudeCodeProcessID})
	return claudecode.Foreground{Transcript: transcript}, err
}

// run は、Claude Code が起動して、会話の最初の行を書いたことにする。
func (p *claudeCodeShell) run(t *testing.T) {
	t.Helper()
	record := `{"pid":` + strconv.Itoa(claudeCodeProcessID) + `,"sessionId":"` + claudeCodeSessionID + `"}`
	writeFileIn(t, filepath.Join(p.configDirectory, "sessions", strconv.Itoa(claudeCodeProcessID)+".json"), record)
	writeFileIn(t, p.transcriptPath(), `{"type":"user","uuid":"u1","message":{"content":"並び順を直して"}}`+"\n")
	p.mutex.Lock()
	p.running = true
	p.mutex.Unlock()
}

func (p *claudeCodeShell) transcriptPath() string {
	return filepath.Join(p.configDirectory, "projects", "-work-pelican", claudeCodeSessionID+".jsonl")
}

// say は、会話の記録に1行足す。
func (p *claudeCodeShell) say(t *testing.T) {
	t.Helper()
	file, err := os.OpenFile(p.transcriptPath(), os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if _, err := file.WriteString(`{"type":"assistant","uuid":"a1","message":{"content":[{"type":"text","text":"直しました。"}]}}` + "\n"); err != nil {
		t.Fatal(err)
	}
}

func (p *claudeCodeShell) lastSearch() context.Context {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	return p.searchedWith
}

func writeFileIn(t *testing.T, path, contents string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
}

func openClaudeCodeShell(t *testing.T) (*terminal.Session, *claudeCodeShell) {
	t.Helper()
	shell := &claudeCodeShell{fakeProcess: newFakeProcess(), configDirectory: t.TempDir()}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "pelican", Title: "pelican",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return shell, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		registry.ForceClose()
		_ = registry.Wait()
	})
	return session, shell
}

// noticed は、stream に会話の知らせが来るのを待ち、そのときエンジンが記録を見ていたかを返す。
func noticed(t *testing.T, stream *terminal.Stream) bool {
	t.Helper()
	select {
	case <-stream.ConversationChanged():
		return stream.ConversationWatched()
	case <-time.After(conversationNoticeLimit):
		t.Fatal("the conversation notice did not come")
		return false
	}
}

func staysQuiet(t *testing.T, stream *terminal.Stream, why string) {
	t.Helper()
	select {
	case <-stream.ConversationChanged():
		t.Fatalf("a conversation notice came, but %s", why)
	case <-time.After(quietConversationWait):
	}
}

func TestAStreamThatWatchesTheConversationLearnsWhenItChanges(t *testing.T) {
	session, shell := openClaudeCodeShell(t)
	_, stream := attach(t, session)
	session.SetStreamWatchingConversation(stream, true)

	// 見始めたら、すぐに今の様子を知らせる。まだ Claude Code はいない。
	if noticed(t, stream) {
		t.Fatal("watched = true before Claude Code started")
	}
	shell.run(t)
	if !noticed(t, stream) {
		t.Fatal("watched = false after Claude Code wrote its transcript")
	}
	staysQuiet(t, stream, "the transcript did not change")
	shell.say(t)
	if !noticed(t, stream) {
		t.Fatal("watched = false after the transcript grew")
	}
	if err := os.Remove(shell.transcriptPath()); err != nil {
		t.Fatal(err)
	}
	if noticed(t, stream) {
		t.Fatal("watched = true after the transcript was gone")
	}
}

func TestOnlyTheStreamsThatAskLearnOfTheConversation(t *testing.T) {
	session, shell := openClaudeCodeShell(t)
	shell.run(t)
	_, watching := attach(t, session)
	_, other := attach(t, session)
	session.SetStreamWatchingConversation(watching, true)
	if !noticed(t, watching) {
		t.Fatal("watched = false with a transcript")
	}
	staysQuiet(t, other, "that stream did not ask")

	// あとから見始めたストリームにも、確かめ済みの様子をすぐ知らせる。
	session.SetStreamWatchingConversation(other, true)
	if !noticed(t, other) {
		t.Fatal("watched = false for the stream that asked later")
	}
}

func TestTheConversationIsNoLongerCheckedOnceNoStreamWatchesIt(t *testing.T) {
	session, shell := openClaudeCodeShell(t)
	_, first := attach(t, session)
	_, second := attach(t, session)
	session.SetStreamWatchingConversation(first, true)
	session.SetStreamWatchingConversation(second, true)
	noticed(t, first)
	watching := shell.lastSearch()

	// 1つが見るのをやめても、もう1つが見ているあいだは続ける。最後の1つが外れたら止める。
	session.SetStreamWatchingConversation(first, false)
	if watching.Err() != nil {
		t.Fatal("the watch stopped while another stream still watched the conversation")
	}
	session.Detach(second)
	testwait.Until(t, func() bool { return watching.Err() != nil })
	staysQuiet(t, first, "no stream watches the conversation")
}
