package claudecode

import (
	"bytes"
	_ "embed"
	"errors"
	"path"
	"strconv"
	"strings"
)

// foregroundProbeScript は、SSH の接続先で、同じ接続の対話のシェルと、その前面のプロセスグループを探すスクリプト
// である。出力の形はスクリプトの始めに書いてある。
//
//go:embed remote_foreground_probe.sh
var foregroundProbeScript []byte

// foregroundProbeCommand は、スクリプトを動かすコマンドの行である。コマンドの行は接続先のログインシェル（fish や
// tcsh のこともある）が読むので、スクリプトは標準入力で渡す。exec で sh に置き換えるのは、スクリプトの親を、接続
// ごとのサーバーのプロセスにするためである。
const foregroundProbeCommand = "exec sh -s"

// probeHeader は、スクリプトの出力の始まりの語である。ログインシェルが先に何か書いても、そこから読む。
const probeHeader = "sshc-foreground-probe"

var (
	// errNoProcFolder は、接続先に /proc が無い（Linux でない）ことを表す。
	errNoProcFolder = errors.New("claudecode: the remote host has no /proc")
	// errShellUnknown は、接続の対話のシェルを1つに決められないことを表す。
	errShellUnknown = errors.New("claudecode: the interactive shell of the connection is unknown")
	// errMalformedProbe は、スクリプトの出力が終わりまで届いていないか、形が違うことを表す。
	errMalformedProbe = errors.New("claudecode: the output of the remote probe is malformed")
)

// remoteForeground は、接続先の対話のシェルと、その前面のプロセスグループのプロセスである。
type remoteForeground struct {
	shell int
	// group は、シェルの PTY の前面のプロセスグループの番号である。シェルがプロンプトにいるときは、シェル自身の
	// グループである。
	group     int
	processes []remoteProcess
}

// remoteProcess は、前面のプロセスグループのプロセス1つと、その環境変数から決めたフォルダである。決められない
// フォルダは "" である。
type remoteProcess struct {
	process RunningProcess
	// configDirectory は、そのプロセスが Claude Code なら使う設定のフォルダである。
	configDirectory string
	// cacheDirectory は、そのユーザーのキャッシュのフォルダである。Claude Code に渡す画像を置く。
	cacheDirectory string
}

// parseForegroundProbe は、スクリプトの出力を読む。
func parseForegroundProbe(output []byte) (remoteForeground, error) {
	start := bytes.Index(output, []byte(probeHeader+"\x00"))
	if start < 0 {
		return remoteForeground{}, errMalformedProbe
	}
	words := probeWords{words: strings.Split(string(output[start+len(probeHeader)+1:]), "\x00")}
	switch words.next() {
	case "no-proc":
		return remoteForeground{}, errNoProcFolder
	case "shells":
	default:
		return remoteForeground{}, errMalformedProbe
	}
	if words.next() != "1" {
		return remoteForeground{}, errShellUnknown
	}
	if words.next() != "shell" {
		return remoteForeground{}, errMalformedProbe
	}
	shell, shellOK := processNumber(words.next())
	group, groupOK := processNumber(words.next())
	if !shellOK || !groupOK {
		return remoteForeground{}, errMalformedProbe
	}
	foreground := remoteForeground{shell: shell, group: group}
	for {
		switch words.next() {
		case "end":
			return foreground, nil
		case "process":
			process, ok := words.process()
			if !ok {
				return remoteForeground{}, errMalformedProbe
			}
			foreground.processes = append(foreground.processes, process)
		default:
			return remoteForeground{}, errMalformedProbe
		}
	}
}

// probeWords は、NUL で区切った出力を、前から1語ずつ読む。
type probeWords struct {
	words    []string
	position int
}

// next は、次の語を返す。語が尽きたら "" を返す。
func (w *probeWords) next() string {
	word := w.peek()
	if w.position < len(w.words) {
		w.position++
	}
	return word
}

func (w *probeWords) peek() string {
	if w.position >= len(w.words) {
		return ""
	}
	return w.words[w.position]
}

// process は、process の語に続く、番号、開始の値、環境変数を読む。
func (w *probeWords) process() (remoteProcess, bool) {
	id, ok := processNumber(w.next())
	startMark := w.next()
	if !ok || startMark == "" || strings.Trim(startMark, "0123456789") != "" {
		return remoteProcess{}, false
	}
	variables := map[string]string{}
	// 環境変数の語は、どれも = を含む。含まない語は、次のプロセスか終わりの印である。
	for strings.Contains(w.peek(), "=") {
		name, value, _ := strings.Cut(w.next(), "=")
		if _, seen := variables[name]; !seen {
			variables[name] = value
		}
	}
	process := remoteProcess{process: RunningProcess{ID: id, StartMark: startMark}}
	process.configDirectory, process.cacheDirectory = remoteFolders(variables)
	return process, true
}

// remoteFolders は、環境変数から、Claude Code の設定のフォルダと、ユーザーのキャッシュのフォルダを決める。接続先は
// Linux なので、パスは / で区切る。相対の場所は、プロセスの作業フォルダから数えるもので、ここでは決められない。
// 環境変数の名前は、スクリプトが出すものだけを見る。値に改行のある別の変数が、行の始まりに見えることがある。
func remoteFolders(variables map[string]string) (configDirectory, cacheDirectory string) {
	home := variables["HOME"]
	if !path.IsAbs(home) {
		home = ""
	}
	switch configured := variables[configDirectoryVariable]; {
	case configured != "" && path.IsAbs(configured):
		configDirectory = path.Clean(configured)
	case configured == "" && home != "":
		configDirectory = path.Join(home, ".claude")
	}
	// XDG の決まりでは、相対の XDG_CACHE_HOME は無いものとして扱う。
	switch cache := variables["XDG_CACHE_HOME"]; {
	case path.IsAbs(cache):
		cacheDirectory = path.Clean(cache)
	case home != "":
		cacheDirectory = path.Join(home, ".cache")
	}
	return configDirectory, cacheDirectory
}

// processNumber は、プロセスの番号として読める語を読む。
func processNumber(word string) (int, bool) {
	number, err := strconv.Atoi(word)
	return number, err == nil && number > 0
}
