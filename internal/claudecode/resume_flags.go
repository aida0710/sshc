package claudecode

import (
	"regexp"
	"slices"
	"strings"
)

// Claude Code を同じ会話で起動し直すとき、起動に付いていたフラグのうち、付け直すものを決める。付け直すのは、決めた
// フラグと、決めた形の値だけである。ほかのフラグ（--system-prompt、--mcp-config、--settings など）は、値にシークレット
// を含みうるので、記録にも、打ち込むコマンドにも入れない。許可の確かめを緩めるもの（--dangerously-skip-permissions と、
// --permission-mode の bypassPermissions・acceptEdits・auto）も付け直さない。起動し直した Claude Code は、許可を
// ふつうに確かめる状態か、それより厳しい状態（plan、dontAsk）で始まる。緩めた状態に戻すのは、ユーザーが自分で選ぶ。

var (
	// modelName は、モデルの別名（opus、opus[1m]）と、正式の名前や Bedrock の ID（anthropic.claude-…-v1:0）である。
	// 値は、どのログインシェルにも同じ意味で打ち込める文字だけにする（打ち込むコマンドに入れるため）。
	modelName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:/@\[\]-]{0,127}$`)
	agentName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
)

// keptValueFlags は、値を取るフラグのうち付け直すものと、受け付ける値の形である。
var keptValueFlags = map[string]*regexp.Regexp{
	"--model":           modelName,
	"--effort":          regexp.MustCompile(`^(low|medium|high|xhigh|max)$`),
	"--permission-mode": regexp.MustCompile(`^(manual|plan|dontAsk)$`),
	"--agent":           agentName,
}

// keptSwitches は、値を取らないフラグのうち、付け直すものである。
var keptSwitches = []string{"--chrome", "--no-chrome", "--ide", "--verbose"}

// printRunFlags は、対話をせずに答えを出して終わる起動である。続ける会話の画面が無いので、起動し直さない。
var printRunFlags = []string{"-p", "--print"}

// ResumeFlags は、Claude Code の起動の引数 arguments（プログラムの名前のあとの語）から、起動し直すときに付け直す
// フラグを、打ち込む順の語で返す。値は `--model opus` のように別の語にする。同じフラグが2度あれば、Claude Code と
// 同じく後のものを使う。返した語をもう一度渡すと、同じ語が返る。
//
// arguments にはシークレットが入りうるので、返すもののほかは、どこにも書かない。
func ResumeFlags(arguments []string) []string {
	values := map[string]string{}
	var order []string
	note := func(flag, value string) {
		if _, seen := values[flag]; !seen {
			order = append(order, flag)
		}
		values[flag] = value
	}
	for index := 0; index < len(arguments); index++ {
		flag, inlineValue, hasInlineValue := strings.Cut(arguments[index], "=")
		if slices.Contains(keptSwitches, arguments[index]) {
			note(arguments[index], "")
			continue
		}
		pattern, kept := keptValueFlags[flag]
		if !kept {
			continue
		}
		value := inlineValue
		if !hasInlineValue {
			if index+1 == len(arguments) {
				break
			}
			index++
			value = arguments[index]
		}
		if pattern.MatchString(value) {
			note(flag, value)
		} else if _, seen := values[flag]; seen {
			// 後のフラグが受け付けない値なら、前の値も付け直さない。Claude Code は後の値で動いていた。
			delete(values, flag)
			order = slices.DeleteFunc(order, func(kept string) bool { return kept == flag })
		}
	}
	words := make([]string, 0, 2*len(order))
	for _, flag := range order {
		words = append(words, flag)
		if value := values[flag]; value != "" {
			words = append(words, value)
		}
	}
	return words
}

// isPrintRun は、arguments が、対話をせずに答えを出して終わる起動（-p、--print）かを返す。
func isPrintRun(arguments []string) bool {
	return slices.ContainsFunc(arguments, func(argument string) bool { return slices.Contains(printRunFlags, argument) })
}

// IsConversationID は、id が Claude Code の会話の番号の形かを返す。
func IsConversationID(id string) bool {
	return sessionIdentifier.MatchString(id)
}
