package terminal

import (
	"path"
	"regexp"
	"strings"
)

// 一覧とペインの名前に出す、前面のプログラムの名前を決める。カーネルが覚えている名前（comm）は、Python や Node の
// スクリプトでは python3・node になり、長い名前は途中で切れる。起動の引数（argv）から、ユーザーが打った名前に
// 近いものを選ぶ。引数そのものは画面にも記録にも出さない。パスワードやトークンが入っていることがある。

// MaxProgramName は、プログラムの名前として出す文字数の上限である。OSC 7501 の app の上限（32）より長い
// スクリプトの名前もあるので、一覧の幅で切れる程度の長さで止める。
const MaxProgramName = 48

// truncatedCommandLength は、カーネルが覚えている名前が切れているかもしれない長さである。Linux は 15 バイト
// （TASK_COMM_LEN − 1）、macOS は 16 バイト（MAXCOMLEN）で切る。
const truncatedCommandLength = 15

var (
	pythonInterpreter = regexp.MustCompile(`^python[0-9.]*$`)
	// scriptExtension は、スクリプトの名前から外す拡張子である。yt-dlp のように拡張子の無いものと並べたとき、
	// 同じ見え方にする。
	scriptExtension = regexp.MustCompile(`\.(?:py|pyw|js|mjs|cjs|ts|mts|cts|rb|pl|php)$`)
	// entryFileName は、パッケージの入り口のファイルの名前である。名前としては何も言わないので、上のフォルダの
	// 名前で呼ぶ（…/gemini-cli/dist/index.js は gemini-cli）。
	entryFileName = regexp.MustCompile(`^(?:index|main|cli|__main__|bin|run|start|entry)$`)
	// buildFolderName は、入り口のファイルを入れるフォルダとしてよく使う名前である。パッケージの名前ではない。
	buildFolderName = regexp.MustCompile(`^(?:dist|bin|lib|build|src|out|cli|esm|cjs)$`)
)

// ProgramName は、カーネルが覚えている名前 command と、起動の引数 arguments（argv。分からなければ nil）から、
// 一覧に出すプログラムの名前を決める。
func ProgramName(command string, arguments []string) string {
	name := command
	if len(arguments) > 0 && len(command) >= truncatedCommandLength {
		if invoked := path.Base(arguments[0]); strings.HasPrefix(invoked, command) {
			name = invoked
		}
	}
	if script := interpretedScript(name, arguments); script != "" {
		name = script
	}
	return cleanDisplayText(name, MaxProgramName)
}

// interpretedScript は、インタープリタ interpreter が引数 arguments で動かしているスクリプトの名前を返す。
// インタープリタでないとき、スクリプトでなく式（-c、-e）を動かしているとき、分からないときは ""。
func interpretedScript(interpreter string, arguments []string) string {
	if len(arguments) < 2 {
		return ""
	}
	options := arguments[1:]
	switch {
	case pythonInterpreter.MatchString(interpreter):
		return pythonScript(options)
	case interpreter == "node" || interpreter == "nodejs":
		return scriptAfterOptions(options, nodeOptionsWithValue, nodeInlineCode)
	case interpreter == "bun":
		return bunScript(options)
	case interpreter == "deno":
		return denoScript(options)
	case interpreter == "ruby" || interpreter == "perl" || interpreter == "php":
		return scriptAfterOptions(options, nil, scriptInlineCode)
	}
	return ""
}

var (
	// nodeOptionsWithValue は、Node の、次の引数を値に取るオプションである。値をスクリプトと読まないために要る。
	nodeOptionsWithValue = map[string]bool{
		"-r": true, "--require": true, "--import": true, "--loader": true, "--experimental-loader": true,
		"-C": true, "--conditions": true, "--env-file": true, "--title": true,
	}
	nodeInlineCode   = map[string]bool{"-e": true, "--eval": true, "-p": true, "--print": true}
	scriptInlineCode = map[string]bool{"-e": true, "-E": true, "-r": true}
	// pythonOptionsWithValue は、Python の、次の引数を値に取るオプションである。
	pythonOptionsWithValue = map[string]bool{"-W": true, "-X": true, "--check-hash-based-pycs": true}
)

// pythonScript は、python の引数から、動かしているスクリプトかモジュール（-m）の名前を返す。
func pythonScript(options []string) string {
	for index := 0; index < len(options); index++ {
		option := options[index]
		switch {
		case option == "-m" && index+1 < len(options):
			return options[index+1]
		case strings.HasPrefix(option, "-m") && len(option) > 2:
			return option[2:]
		case option == "-c" || strings.HasPrefix(option, "-c"):
			return ""
		case option == "--" && index+1 < len(options):
			return scriptName(options[index+1])
		case pythonOptionsWithValue[option]:
			index++
		case option == "-" || !strings.HasPrefix(option, "-"):
			return scriptName(option)
		}
	}
	return ""
}

// scriptAfterOptions は、オプションのあとの最初の引数をスクリプトとして名前を返す。valued は次の引数を値に取る
// オプション、inline はスクリプトの代わりに式を取るオプションである。
func scriptAfterOptions(options []string, valued, inline map[string]bool) string {
	for index := 0; index < len(options); index++ {
		option := options[index]
		switch {
		case inline[option]:
			return ""
		case option == "--" && index+1 < len(options):
			return scriptName(options[index+1])
		case valued[option]:
			index++
		case !strings.HasPrefix(option, "-"):
			return scriptName(option)
		}
	}
	return ""
}

// bunScript は、bun の引数からスクリプトの名前を返す。`bun install` のようなサブコマンドと、package.json の
// スクリプトの名前（`bun run dev`）は、bun のままにする。
func bunScript(options []string) string {
	first := firstOperand(options)
	if first < 0 {
		return ""
	}
	candidate := options[first]
	if candidate == "run" {
		next := firstOperand(options[first+1:])
		if next < 0 {
			return ""
		}
		candidate = options[first+1+next]
	}
	if !looksLikeScriptPath(candidate) {
		return ""
	}
	return scriptName(candidate)
}

// denoScript は、`deno run … script.ts` のスクリプトの名前を返す。ほかのサブコマンドは deno のままにする。
func denoScript(options []string) string {
	first := firstOperand(options)
	if first < 0 || options[first] != "run" {
		return ""
	}
	next := firstOperand(options[first+1:])
	if next < 0 {
		return ""
	}
	return scriptName(options[first+1+next])
}

// firstOperand は、オプションでない最初の引数の位置を返す。無ければ -1。
func firstOperand(arguments []string) int {
	for index, argument := range arguments {
		if !strings.HasPrefix(argument, "-") {
			return index
		}
	}
	return -1
}

// looksLikeScriptPath は、引数がファイルを指していそうか（区切りか拡張子を含む）を返す。
func looksLikeScriptPath(argument string) bool {
	return strings.Contains(argument, "/") || scriptExtension.MatchString(argument)
}

// scriptName は、スクリプトのパスから、一覧に出す名前を返す。node_modules の中のパッケージは、パッケージの名前に
// する（`…/node_modules/@google/gemini-cli/dist/index.js` は gemini-cli）。
func scriptName(script string) string {
	if script == "" || script == "-" {
		return ""
	}
	segments := strings.Split(path.Clean(script), "/")
	if name := packageName(segments); name != "" {
		return name
	}
	name := scriptExtension.ReplaceAllString(segments[len(segments)-1], "")
	for index := len(segments) - 2; entryFileName.MatchString(name) && index >= 0; index-- {
		folder := segments[index]
		if folder == "" || folder == "." || folder == ".." {
			break
		}
		if !buildFolderName.MatchString(folder) {
			return folder
		}
	}
	return name
}

// packageName は、パスが node_modules の中を指すとき、そのパッケージの名前（スコープは外す）を返す。
func packageName(segments []string) string {
	for index := len(segments) - 2; index >= 0; index-- {
		if segments[index] != "node_modules" {
			continue
		}
		name := segments[index+1]
		if strings.HasPrefix(name, "@") && index+2 < len(segments) {
			name = segments[index+2]
		}
		return name
	}
	return ""
}

// SplitCommandLine は、/proc/<pid>/cmdline の、NUL で区切った起動の引数を分ける。終わりの NUL は区切りではない。
func SplitCommandLine(commandLine []byte) []string {
	text := strings.TrimRight(string(commandLine), "\x00")
	if text == "" {
		return nil
	}
	return strings.Split(text, "\x00")
}
