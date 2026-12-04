// Package claudecode は、このマシンで動いている Claude Code の会話の記録を読む。
//
// 読むのは Claude Code が自分のために書く非公開のファイルで、形はバージョンで変わりうる（2.1.334 で確認）。
// 読めないものは誤って出さず、読めなかったと答える。
package claudecode

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
)

// ErrNoTranscript は、そのプロセスの会話の記録が見つからないことを表す。Claude Code でないプロセス、
// 記録の形が変わったバージョン、まだ1度も発言していない会話がこれに当たる。
var ErrNoTranscript = errors.New("claudecode: no transcript for the process")

// sessionIdentifier は、Claude Code の会話の番号（UUID）の形である。ファイル名の一部にするので、
// ほかの文字を含むものは使わない。
var sessionIdentifier = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

// maximumSessionRecordBytes は、プロセスごとの記録として読む大きさの上限である。実物は1 KiB ほどで、
// それより桁違いに大きいファイルは別のものなので読まない。
const maximumSessionRecordBytes = 64 << 10

// RunningProcess は、Claude Code かもしれない、動いているプロセス1つである。
type RunningProcess struct {
	ID int
	// StartMark は、OS が覚えているプロセスの開始の値である（Linux は /proc/<pid>/stat の starttime）。Claude Code
	// は同じ値を記録の procStart に書く。空なら比べない。
	StartMark string
}

// TranscriptPath は、Claude Code のプロセス process がいま書いている会話の記録の場所を返す。
// configDirectory は、そのプロセスの Claude Code の設定のフォルダ（ProcessConfigDirectory）である。
//
// Claude Code は、動いているあいだ sessions/<プロセスの番号>.json に会話の番号を書き、会話を
// projects/<作業フォルダから作った名前>/<会話の番号>.jsonl に追記する。フォルダの名前の作り方には頼らず、
// 会話の番号で探す。
func TranscriptPath(configDirectory string, process RunningProcess) (string, error) {
	record, err := readBounded(filepath.Join(configDirectory, "sessions", strconv.Itoa(process.ID)+".json"), maximumSessionRecordBytes)
	if err != nil {
		return "", errors.Join(ErrNoTranscript, err)
	}
	var session struct {
		ProcessID    int    `json:"pid"`
		SessionID    string `json:"sessionId"`
		ProcessStart string `json:"procStart"`
	}
	if err := json.Unmarshal(record, &session); err != nil {
		return "", errors.Join(ErrNoTranscript, err)
	}
	// 終わったプロセスの番号は別のプロセスに使い回される。記録が自分の番号を言っているものだけを使う。強制終了
	// された Claude Code は記録を消さないので、番号が同じでも開始の値が違えば、前のプロセスの記録である。
	if session.ProcessID != process.ID || !sessionIdentifier.MatchString(session.SessionID) {
		return "", ErrNoTranscript
	}
	if process.StartMark != "" && session.ProcessStart != "" && session.ProcessStart != process.StartMark {
		return "", ErrNoTranscript
	}
	transcripts, err := filepath.Glob(filepath.Join(escapeGlob(configDirectory), "projects", "*", session.SessionID+".jsonl"))
	if err != nil || len(transcripts) != 1 {
		return "", ErrNoTranscript
	}
	return transcripts[0], nil
}

var globMeta = regexp.MustCompile(`[\\*?\[]`)

// escapeGlob は、フォルダの名前を、Glob がそのままの文字として読む形にする。
func escapeGlob(path string) string {
	return globMeta.ReplaceAllString(path, `\$0`)
}

func readBounded(path string, limit int64) ([]byte, error) {
	info, err := os.Stat(path)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() > limit {
		return nil, errors.New("claudecode: not a file of the expected size")
	}
	return os.ReadFile(path)
}
