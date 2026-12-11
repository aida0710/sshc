package claudecode_test

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/claudecode"
)

// 接続先は架空のホスト pelican である。シェル 3100 の前面で、ラッパー 3200 が Claude Code 3201 を動かしている。
const (
	remoteShell      = 3100
	remoteGroup      = 3200
	remoteWrapper    = 3200
	remoteClaudeCode = 3201
	remoteStart      = "46486312"
	remoteConfig     = "/srv/pelican/claude"
	remoteCache      = "/srv/pelican/cache"
)

// fakeRemote は、SSH の接続先に見立てたフォルダ root と、特定のスクリプトの答えである。接続先のパス /x は
// root/x に当たる。
type fakeRemote struct {
	root      string
	probe     []byte
	probeErr  error
	filesErr  error
	probes    atomic.Int32
	filesUsed atomic.Int32
	// read は、ファイルから読んだバイトの数である。
	read atomic.Int64
}

func (r *fakeRemote) RunProbe(_ context.Context, command string, script []byte) ([]byte, error) {
	r.probes.Add(1)
	if command != "exec sh -s" || !strings.Contains(string(script), "/proc") {
		return nil, fmt.Errorf("unexpected probe %q", command)
	}
	return r.probe, r.probeErr
}

func (r *fakeRemote) Files(context.Context) (claudecode.WritableFiles, error) {
	r.filesUsed.Add(1)
	if r.filesErr != nil {
		return nil, r.filesErr
	}
	return rootedFiles{remote: r}, nil
}

func (r *fakeRemote) local(path string) string {
	return filepath.Join(r.root, filepath.FromSlash(path))
}

// rootedFiles は、接続先のパスを fakeRemote のフォルダの中で読み書きする。
type rootedFiles struct{ remote *fakeRemote }

func (f rootedFiles) Stat(path string) (fs.FileInfo, error) {
	return claudecode.LocalFiles{}.Stat(f.remote.local(path))
}

func (f rootedFiles) ReadDir(path string) ([]fs.FileInfo, error) {
	return claudecode.LocalFiles{}.ReadDir(f.remote.local(path))
}

func (f rootedFiles) OpenAt(path string, offset int64) (io.ReadCloser, error) {
	file, err := claudecode.LocalFiles{}.OpenAt(f.remote.local(path), offset)
	if err != nil {
		return nil, err
	}
	return countedReader{ReadCloser: file, read: &f.remote.read}, nil
}

func (f rootedFiles) MakeDirectory(path string) error {
	return claudecode.LocalFiles{}.MakeDirectory(f.remote.local(path))
}

func (f rootedFiles) CreateExclusive(path string) (io.WriteCloser, error) {
	return claudecode.LocalFiles{}.CreateExclusive(f.remote.local(path))
}

func (f rootedFiles) Remove(path string) error {
	return claudecode.LocalFiles{}.Remove(f.remote.local(path))
}

type countedReader struct {
	io.ReadCloser
	read *atomic.Int64
}

func (r countedReader) Read(b []byte) (int, error) {
	count, err := r.ReadCloser.Read(b)
	r.read.Add(int64(count))
	return count, err
}

// probeProcess は、特定のスクリプトが出す、前面のグループのプロセス1つである。
type probeProcess struct {
	id          int
	start       string
	environment []string
}

// probeOutput は、特定のスクリプトの出力の形（remote_foreground_probe.sh）を作る。
func probeOutput(shell, group int, processes ...probeProcess) []byte {
	words := []string{"sshc-foreground-probe", "shells", "1", "shell", strconv.Itoa(shell), strconv.Itoa(group)}
	for _, process := range processes {
		words = append(words, "process", strconv.Itoa(process.id), process.start)
		words = append(words, process.environment...)
	}
	words = append(words, "end")
	return []byte(strings.Join(words, "\x00") + "\x00")
}

var claudeCodeEnvironment = []string{"HOME=/home/r100", "CLAUDE_CONFIG_DIR=" + remoteConfig, "XDG_CACHE_HOME=" + remoteCache}

// newPelican は、Claude Code が会話 lines を書いている接続先を作る。
func newPelican(t *testing.T, lines ...string) *fakeRemote {
	t.Helper()
	remote := &fakeRemote{root: t.TempDir()}
	remote.probe = probeOutput(remoteShell, remoteGroup,
		probeProcess{id: remoteWrapper, start: "46486311", environment: claudeCodeEnvironment},
		probeProcess{id: remoteClaudeCode, start: remoteStart, environment: claudeCodeEnvironment})
	remote.writeStat(t, fakeStat{id: remoteShell, group: remoteShell, foreground: remoteGroup, start: "46485400"})
	remote.writeStat(t, fakeStat{id: remoteWrapper, group: remoteGroup, foreground: remoteGroup, start: "46486311"})
	remote.writeStat(t, fakeStat{id: remoteClaudeCode, group: remoteGroup, foreground: remoteGroup, start: remoteStart})
	remote.writeSessionRecord(t, remoteClaudeCode, sessionID)
	writeFile(t, remote.local(remoteConfig+"/projects/-work-pelican/"+sessionID+".jsonl"), strings.Join(lines, "\n")+"\n")
	return remote
}

// fakeStat は、/proc/<pid>/stat に書くプロセス1つである。group はそのプロセスのグループ、foreground はその PTY の
// 前面のグループである。
type fakeStat struct {
	id, group, foreground int
	start                 string
}

// writeStat は、プロセス stat.id の /proc/<pid>/stat を書く。
func (r *fakeRemote) writeStat(t *testing.T, stat fakeStat) {
	t.Helper()
	line := fmt.Sprintf("%d (node (x)) S 1 %d %d 34816 %d 4194304 0 0 0 0 0 0 0 0 20 0 1 0 %s 1000 100 0\n",
		stat.id, stat.group, stat.group, stat.foreground, stat.start)
	writeFile(t, r.local("/proc/"+strconv.Itoa(stat.id)+"/stat"), line)
}

func (r *fakeRemote) writeSessionRecord(t *testing.T, id int, session string) {
	t.Helper()
	writeFile(t, r.local(remoteConfig+"/sessions/"+strconv.Itoa(id)+".json"),
		`{"pid":`+strconv.Itoa(id)+`,"sessionId":"`+session+`","procStart":"`+remoteStart+`"}`)
}

func (r *fakeRemote) appendLine(t *testing.T, line string) {
	t.Helper()
	file, err := os.OpenFile(r.local(remoteConfig+"/projects/-work-pelican/"+sessionID+".jsonl"), os.O_APPEND|os.O_WRONLY, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	if _, err := file.WriteString(line + "\n"); err != nil {
		t.Fatal(err)
	}
}

func findConversation(t *testing.T, finder *claudecode.RemoteFinder) claudecode.Conversation {
	t.Helper()
	foreground, err := finder.Find(context.Background())
	if err != nil {
		t.Fatalf("Find() = %v", err)
	}
	conversation, err := foreground.Transcript.ReadConversation()
	if err != nil {
		t.Fatal(err)
	}
	return conversation
}

func TestRemoteClaudeCodeIsIdentifiedOnceAndOnlyCheckedOnLaterRequests(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	finder := claudecode.NewRemoteFinder(remote)
	for range 3 {
		conversation := findConversation(t, finder)
		if len(conversation.Entries) != 1 || conversation.Entries[0].Text != "deploy dunlin" {
			t.Fatalf("entries = %+v", conversation.Entries)
		}
	}
	if probes, opened := remote.probes.Load(), remote.filesUsed.Load(); probes != 1 || opened != 3 {
		t.Fatalf("probes = %d, Files() = %d; want the probe once", probes, opened)
	}
}

func TestShellOfTheConnectionIsIdentifiedOnceForTitlesAndConversations(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	finder := claudecode.NewRemoteFinder(remote)
	for range 2 {
		shell, err := finder.InteractiveShell(context.Background())
		if err != nil || shell != remoteShell {
			t.Fatalf("InteractiveShell() = %d, %v; want %d", shell, err, remoteShell)
		}
	}
	findConversation(t, finder)
	if probes := remote.probes.Load(); probes != 1 {
		t.Fatalf("probes = %d, want the shell identified once", probes)
	}
}

func TestHostWhoseShellCannotBeToldIsNotProbedForItAgain(t *testing.T) {
	remote := newPelican(t)
	remote.probe = []byte("sshc-foreground-probe\x00no-proc\x00")
	finder := claudecode.NewRemoteFinder(remote)
	for range 2 {
		if _, err := finder.InteractiveShell(context.Background()); err == nil {
			t.Fatal("InteractiveShell() on a host without /proc succeeded")
		}
	}
	if probes := remote.probes.Load(); probes != 1 {
		t.Fatalf("probes = %d, want one", probes)
	}
}

func TestAnotherProgramInFrontOfTheShellMakesTheFinderIdentifyAgain(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	finder := claudecode.NewRemoteFinder(remote)
	findConversation(t, finder)
	// Claude Code を止め（Ctrl-Z）、シェルがプロンプトに戻った。
	remote.writeStat(t, fakeStat{id: remoteShell, group: remoteShell, foreground: remoteShell, start: "46485400"})
	remote.probe = probeOutput(remoteShell, remoteShell, probeProcess{id: remoteShell, start: "46485400", environment: []string{"HOME=/home/r100"}})
	if _, err := finder.Find(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("Find() at the prompt = %v, want ErrNoTranscript", err)
	}
	if probes := remote.probes.Load(); probes != 2 {
		t.Fatalf("probes = %d, want another one when the foreground changed", probes)
	}
}

func TestClaudeCodeRestartedUnderTheSameNumberIsIdentifiedAgain(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	finder := claudecode.NewRemoteFinder(remote)
	findConversation(t, finder)
	// ラッパーが Claude Code を起動し直し、前の番号が使い回された。記録は前のプロセスのものである。
	remote.writeStat(t, fakeStat{id: remoteClaudeCode, group: remoteGroup, foreground: remoteGroup, start: "46499999"})
	remote.probe = probeOutput(remoteShell, remoteGroup,
		probeProcess{id: remoteWrapper, start: "46486311", environment: claudeCodeEnvironment},
		probeProcess{id: remoteClaudeCode, start: "46499999", environment: claudeCodeEnvironment})
	if _, err := finder.Find(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("Find() = %v, want ErrNoTranscript for the record of the earlier process", err)
	}
	if probes := remote.probes.Load(); probes != 2 {
		t.Fatalf("probes = %d, want another one when the process changed", probes)
	}
}

func TestHostThatCannotBeProbedIsNotProbedAgain(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	remote.probe = []byte("sshc-foreground-probe\x00no-proc\x00")
	finder := claudecode.NewRemoteFinder(remote)
	for range 3 {
		if _, err := finder.Find(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
			t.Fatalf("Find() = %v, want ErrNoTranscript", err)
		}
	}
	if probes := remote.probes.Load(); probes != 1 {
		t.Fatalf("probes = %d, want one", probes)
	}
}

func TestHostThatRefusesSFTPIsNeitherProbedNorAskedAgain(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	remote.filesErr = errors.New("subsystem request failed")
	finder := claudecode.NewRemoteFinder(remote)
	for range 2 {
		if _, err := finder.Find(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
			t.Fatalf("Find() = %v, want ErrNoTranscript", err)
		}
	}
	if probes, opened := remote.probes.Load(), remote.filesUsed.Load(); probes != 0 || opened != 1 {
		t.Fatalf("probes = %d, Files() = %d; want no probe and one try of SFTP", probes, opened)
	}
}

func TestProbeThatTimedOutIsTriedAgainOnTheNextRequest(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	// 混んでいる接続先で、スクリプトが待つ上限までに終わらなかった。
	remote.probeErr = fmt.Errorf("the remote command did not finish within its time limit: %w", context.DeadlineExceeded)
	finder := claudecode.NewRemoteFinder(remote)
	if _, err := finder.Find(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("Find() = %v, want ErrNoTranscript", err)
	}
	remote.probeErr = nil
	findConversation(t, finder)
	if probes := remote.probes.Load(); probes != 2 {
		t.Fatalf("probes = %d, want the probe tried again", probes)
	}
}

func TestCanceledRequestDoesNotStopLaterOnes(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	remote.probeErr = context.Canceled
	finder := claudecode.NewRemoteFinder(remote)
	canceled, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := finder.Find(canceled); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("Find() = %v", err)
	}
	remote.probeErr = nil
	findConversation(t, finder)
}

func TestTwoClaudeCodesInFrontAreNotGuessedBetween(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	// ラッパーも Claude Code の記録を持っている。
	remote.writeSessionRecord(t, remoteWrapper, "0f0e0d0c-1111-2222-3333-777788889999")
	writeFile(t, remote.local(remoteConfig+"/projects/-work-pelican/0f0e0d0c-1111-2222-3333-777788889999.jsonl"), userLine(t, "u1", "other")+"\n")
	remote.writeStat(t, fakeStat{id: remoteWrapper, group: remoteGroup, foreground: remoteGroup, start: remoteStart})
	remote.probe = probeOutput(remoteShell, remoteGroup,
		probeProcess{id: remoteWrapper, start: remoteStart, environment: claudeCodeEnvironment},
		probeProcess{id: remoteClaudeCode, start: remoteStart, environment: claudeCodeEnvironment})
	if _, err := claudecode.NewRemoteFinder(remote).Find(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("Find() = %v, want ErrNoTranscript", err)
	}
}

func TestSessionIdentifierThatIsNotAUUIDIsNotUsedAsAPath(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	remote.writeSessionRecord(t, remoteClaudeCode, "../../../../etc/passwd")
	if _, err := claudecode.NewRemoteFinder(remote).Find(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("Find() = %v, want ErrNoTranscript", err)
	}
}

func TestNewConversationAfterClearIsFollowed(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	finder := claudecode.NewRemoteFinder(remote)
	findConversation(t, finder)
	cleared := "0f0e0d0c-1111-2222-3333-aaaabbbbcccc"
	writeFile(t, remote.local(remoteConfig+"/projects/-work-pelican/"+cleared+".jsonl"), userLine(t, "u2", "after clear")+"\n")
	// 会話の番号は同じ長さなので、書き直した記録は、大きさが同じで時刻だけが変わる。
	remote.writeSessionRecord(t, remoteClaudeCode, cleared)
	later := time.Now().Add(time.Minute)
	if err := os.Chtimes(remote.local(remoteConfig+"/sessions/"+strconv.Itoa(remoteClaudeCode)+".json"), later, later); err != nil {
		t.Fatal(err)
	}
	conversation := findConversation(t, finder)
	if len(conversation.Entries) != 1 || conversation.Entries[0].Text != "after clear" {
		t.Fatalf("entries = %+v", conversation.Entries)
	}
}

func TestOnlyTheGrownPartOfARemoteTranscriptIsReadAgain(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", strings.Repeat("dunlin ", 2000)))
	finder := claudecode.NewRemoteFinder(remote)
	findConversation(t, finder)
	line := userLine(t, "u2", "next")
	remote.appendLine(t, line)
	before := remote.read.Load()
	conversation := findConversation(t, finder)
	if len(conversation.Entries) != 2 || conversation.Entries[1].Text != "next" {
		t.Fatalf("entries = %+v", conversation.Entries)
	}
	// 読み足すのは、伸びた行と、書き直されていないかを確かめる重なりと、/proc の2つのファイルだけである。
	if read := remote.read.Load() - before; read > int64(len(line)+1+512+2*200) {
		t.Fatalf("read %d bytes for a line of %d", read, len(line)+1)
	}
}

func TestOnlyTheGrownPartOfARemoteTranscriptLongerThanWhatIsKeptIsReadAgain(t *testing.T) {
	// 写しに持つ 4 MiB より長い記録。行は 64 KiB ずつで、写しの始まりは行の途中になる。
	lines := make([]string, 0, 80)
	for index := range 80 {
		lines = append(lines, userLine(t, "u"+strconv.Itoa(index), strings.Repeat("pelican ", 8<<10)))
	}
	remote := newPelican(t, lines...)
	finder := claudecode.NewRemoteFinder(remote)
	findConversation(t, finder)
	line := userLine(t, "last", "next")
	remote.appendLine(t, line)
	before := remote.read.Load()
	conversation := findConversation(t, finder)
	if last := conversation.Entries[len(conversation.Entries)-1]; last.Text != "next" {
		t.Fatalf("last entry = %+v", last)
	}
	if read := remote.read.Load() - before; read > int64(len(line)+1+512+2*200) {
		t.Fatalf("read %d bytes for a line of %d", read, len(line)+1)
	}
}

func TestRewrittenRemoteTranscriptIsReadFromItsStart(t *testing.T) {
	for _, rewritten := range []string{"short", strings.Repeat("longer than before, ", 10) + "end"} {
		remote := newPelican(t, userLine(t, "u1", "deploy dunlin"), userLine(t, "u2", "and mirage"))
		finder := claudecode.NewRemoteFinder(remote)
		findConversation(t, finder)
		writeFile(t, remote.local(remoteConfig+"/projects/-work-pelican/"+sessionID+".jsonl"), userLine(t, "u3", rewritten)+"\n")
		conversation := findConversation(t, finder)
		if len(conversation.Entries) != 1 || conversation.Entries[0].Text != rewritten {
			t.Fatalf("entries after rewriting to %q = %+v", rewritten, conversation.Entries)
		}
	}
}

// saveRemoteImage は、接続先の前面の Claude Code に渡す画像を書き、その場所を返す。
func saveRemoteImage(t *testing.T, remote *fakeRemote) string {
	t.Helper()
	attachedImages, err := claudecode.NewRemoteFinder(remote).FindAttachedImages(context.Background())
	if err != nil {
		t.Fatalf("FindAttachedImages() = %v", err)
	}
	path, err := attachedImages.Save(onePixelPNG)
	if err != nil {
		t.Fatal(err)
	}
	return path
}

func TestImageForRemoteClaudeCodeIsWrittenInTheCacheFolderOfItsUser(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	path := saveRemoteImage(t, remote)
	if !strings.HasPrefix(path, remoteCache+"/sshc/attached-images/") || !strings.HasSuffix(path, ".png") {
		t.Fatalf("path = %q", path)
	}
	if _, err := os.Stat(remote.local(path)); err != nil {
		t.Fatal(err)
	}
}

func TestImageIsTakenForRemoteClaudeCodeThatHasNotSaidAnythingYet(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	// 起動してまだ1度も発言していない Claude Code には、会話の記録のファイルが無い。
	if err := os.Remove(remote.local(remoteConfig + "/projects/-work-pelican/" + sessionID + ".jsonl")); err != nil {
		t.Fatal(err)
	}
	if _, err := claudecode.NewRemoteFinder(remote).Find(context.Background()); !errors.Is(err, claudecode.ErrNoTranscript) {
		t.Fatalf("Find() = %v, want ErrNoTranscript", err)
	}
	if path := saveRemoteImage(t, remote); !strings.HasPrefix(path, remoteCache+"/sshc/attached-images/") {
		t.Fatalf("path = %q", path)
	}
}

func TestImageIsRefusedWhenNoRemoteClaudeCodeIsInFront(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	// 前面のプログラムが、動いているあいだの記録を持たない（Claude Code でない）。
	if err := os.Remove(remote.local(remoteConfig + "/sessions/" + strconv.Itoa(remoteClaudeCode) + ".json")); err != nil {
		t.Fatal(err)
	}
	if _, err := claudecode.NewRemoteFinder(remote).FindAttachedImages(context.Background()); !errors.Is(err, claudecode.ErrNoClaudeCode) {
		t.Fatalf("FindAttachedImages() = %v, want ErrNoClaudeCode", err)
	}
}

func TestRemoteClaudeCodeNamesItsConversationAndTheFlagsToStartItAgainWith(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	writeFile(t, remote.local("/proc/"+strconv.Itoa(remoteClaudeCode)+"/cmdline"),
		"claude\x00--dangerously-skip-permissions\x00--model\x00opus\x00--system-prompt\x00be brief\x00")
	foreground, err := claudecode.NewRemoteFinder(remote).Find(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got := foreground.Resumption; got.Conversation != sessionID || strings.Join(got.Flags, " ") != "--model opus" {
		t.Errorf("Resumption = %+v", got)
	}
}

func TestRemoteClaudeCodeWhoseArgumentsCannotBeReadIsStillContinuedInItsConversation(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	foreground, err := claudecode.NewRemoteFinder(remote).Find(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got := foreground.Resumption; got.Conversation != sessionID || len(got.Flags) != 0 {
		t.Errorf("Resumption = %+v", got)
	}
}

func TestRemoteClaudeCodeRunWithPrintIsNotContinued(t *testing.T) {
	remote := newPelican(t, userLine(t, "u1", "deploy dunlin"))
	writeFile(t, remote.local("/proc/"+strconv.Itoa(remoteClaudeCode)+"/cmdline"), "claude\x00-p\x00summarize\x00")
	foreground, err := claudecode.NewRemoteFinder(remote).Find(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got := foreground.Resumption; got.Conversation != "" {
		t.Errorf("Resumption = %+v, want nothing for a print run", got)
	}
}
