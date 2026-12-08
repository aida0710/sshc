// Package claudecode は、ターミナルで動いている Claude Code の会話の記録を読む。sshc エンジンのマシンの
// Claude Code の記録はそのまま読み、SSH の接続先の Claude Code の記録は SFTP で読む。
//
// 読むのは Claude Code が自分のために書く非公開のファイルで、形はバージョンで変わりうる（2.1.334 で確認）。
// 読めないものは誤って出さず、読めなかったと答える。
package claudecode

import (
	"encoding/json"
	"errors"
	"path"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

// ErrNoTranscript は、そのプロセスの会話の記録が見つからないことを表す。Claude Code でないプロセス、
// 記録の形が変わったバージョン、まだ1度も発言していない会話がこれに当たる。
var ErrNoTranscript = errors.New("claudecode: no transcript for the process")

var errUnexpectedFile = errors.New("claudecode: not a file of the expected size")

// sessionIdentifier は、Claude Code の会話の番号（UUID）の形である。ファイル名の一部にするので、
// ほかの文字を含むものは使わない。
var sessionIdentifier = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

// transcriptExtension は、会話の記録のファイルの名前の、会話の番号のあとに付くものである。
const transcriptExtension = ".jsonl"

// maximumSessionRecordBytes は、プロセスごとの記録として読む大きさの上限である。実物は1 KiB ほどで、
// それより桁違いに大きいファイルは別のものなので読まない。
const maximumSessionRecordBytes = 64 << 10

// transcriptSearchConcurrency は、記録を探すときに、いちどに確かめるフォルダの数である。SFTP では1つの確かめが
// 1往復になるので、重ねて待つ時間を減らす。pkg/sftp が1本の接続で同時に送る要求の数（64）より少なくする。
const transcriptSearchConcurrency = 16

// RunningProcess は、Claude Code かもしれない、動いているプロセス1つである。
type RunningProcess struct {
	ID int
	// StartMark は、OS が覚えているプロセスの開始の値である（Linux は /proc/<pid>/stat の starttime）。Claude Code
	// は同じ値を記録の procStart に書く。空なら比べない。
	StartMark string
}

// Transcript は、Claude Code の会話の記録1つと、それを読む口である。
type Transcript struct {
	files Files
	path  string
}

// sessionRecord は、Claude Code が動いているあいだ sessions/<プロセスの番号>.json に書く記録である。
type sessionRecord struct {
	ProcessID    int    `json:"pid"`
	SessionID    string `json:"sessionId"`
	ProcessStart string `json:"procStart"`
}

// FindTranscript は、Claude Code のプロセス process がいま書いている会話の記録を、files で探す。
// configDirectory は、そのプロセスの Claude Code の設定のフォルダである。
//
// Claude Code は、動いているあいだ sessions/<プロセスの番号>.json に会話の番号を書き、会話を
// projects/<作業フォルダから作った名前>/<会話の番号>.jsonl に追記する。フォルダの名前の作り方には頼らず、
// 会話の番号で探す。
func FindTranscript(files Files, configDirectory string, process RunningProcess) (Transcript, error) {
	record, err := readSessionRecord(files, configDirectory, process)
	if err != nil {
		return Transcript{}, err
	}
	found, err := findTranscriptFile(files, configDirectory, record.SessionID)
	if err != nil {
		return Transcript{}, err
	}
	return Transcript{files: files, path: found}, nil
}

// conversationID は、記録のファイルの名前から読んだ会話の番号である。記録は <会話の番号>.jsonl にある。
func (t Transcript) conversationID() string {
	id := strings.TrimSuffix(path.Base(t.path), transcriptExtension)
	if !IsConversationID(id) {
		return ""
	}
	return id
}

// sessionRecordPath は、番号 processID の Claude Code が会話の番号を書くファイルの場所である。
func sessionRecordPath(configDirectory string, processID int) string {
	return path.Join(configDirectory, "sessions", strconv.Itoa(processID)+".json")
}

// readSessionRecord は、プロセス process の Claude Code の記録を読み、それが process 自身のものかを確かめる。
func readSessionRecord(files Files, configDirectory string, process RunningProcess) (sessionRecord, error) {
	contents, err := readBounded(files, sessionRecordPath(configDirectory, process.ID), maximumSessionRecordBytes)
	if err != nil {
		return sessionRecord{}, errors.Join(ErrNoTranscript, err)
	}
	var record sessionRecord
	if err := json.Unmarshal(contents, &record); err != nil {
		return sessionRecord{}, errors.Join(ErrNoTranscript, err)
	}
	// 終わったプロセスの番号は別のプロセスに使い回される。記録が自分の番号を言っているものだけを使う。強制終了
	// された Claude Code は記録を消さないので、番号が同じでも開始の値が違えば、前のプロセスの記録である。
	// 会話の番号はパスの一部にするので、形を確かめてから使う。
	if record.ProcessID != process.ID || !sessionIdentifier.MatchString(record.SessionID) {
		return sessionRecord{}, ErrNoTranscript
	}
	if process.StartMark != "" && record.ProcessStart != "" && record.ProcessStart != process.StartMark {
		return sessionRecord{}, ErrNoTranscript
	}
	return record, nil
}

// findTranscriptFile は、projects/*/<sessionID>.jsonl に当たるファイルを探す。ちょうど1つのときだけ答える。
func findTranscriptFile(files Files, configDirectory string, sessionID string) (string, error) {
	projects := path.Join(configDirectory, "projects")
	folders, err := files.ReadDir(projects)
	if err != nil {
		return "", errors.Join(ErrNoTranscript, err)
	}
	var (
		mutex   sync.Mutex
		found   []string
		waiting sync.WaitGroup
	)
	slots := make(chan struct{}, transcriptSearchConcurrency)
	for _, folder := range folders {
		candidate := path.Join(projects, folder.Name(), sessionID+transcriptExtension)
		slots <- struct{}{}
		waiting.Go(func() {
			defer func() { <-slots }()
			if info, err := files.Stat(candidate); err == nil && info.Mode().IsRegular() {
				mutex.Lock()
				found = append(found, candidate)
				mutex.Unlock()
			}
		})
	}
	waiting.Wait()
	if len(found) != 1 {
		return "", ErrNoTranscript
	}
	return found[0], nil
}
