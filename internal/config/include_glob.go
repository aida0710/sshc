package config

import (
	"path/filepath"
	"strings"
)

// Include のパターンは、OpenSSH では glob(3)（openbsd-compat/glob.c）、ここでは filepath の Glob と Match が読む。
// 2 つの規則が違う所を、このファイルで OpenSSH に合わせる。

// IncludeMatches は、展開済みの Include のパターン（Edge.Expanded）が path を読むかを返す。読めない書き方の
// パターンは、どのファイルも読まない。
func IncludeMatches(expanded, path string) bool {
	matched, err := filepath.Match(filepathPattern(expanded), path)
	return err == nil && matched && !hiddenFromWildcard(expanded, path)
}

// hiddenFromWildcard は、ドットで始まる名前に、ドットを書いていないワイルドカードで一致したかを返す。OpenSSH は
// そのようなファイルを読まない。名前をドットで始めて無効にした設定が、効いてしまわないようにする。
//
// filepath の Glob と Match は、パターンと同じ段数のパスだけに一致する。
func hiddenFromWildcard(expanded, path string) bool {
	separator := string(filepath.Separator)
	names := strings.Split(path, separator)
	for index, part := range strings.Split(expanded, separator) {
		if index < len(names) && strings.HasPrefix(names[index], ".") &&
			!strings.HasPrefix(part, ".") && strings.ContainsAny(part, "*?[") {
			return true
		}
	}
	return false
}

// filepathPattern は、文字の集まりの書き方を filepath のものに直す。OpenSSH では [!…] が「含まない」で、
// 先頭の ^ はただの文字である。filepath では [^…] が「含まない」になる。
func filepathPattern(expanded string) string {
	var builder strings.Builder
	rest := expanded
	for {
		before, after, opened := strings.Cut(rest, "[")
		class, remainder, closed := strings.Cut(after, "]")
		builder.WriteString(before)
		if !opened || !closed {
			builder.WriteString(rest[len(before):])
			return builder.String()
		}
		if negated, found := strings.CutPrefix(class, "!"); found {
			class = "^" + negated
		} else if literal, found := strings.CutPrefix(class, "^"); found && literal != "" {
			class = literal + "^"
		}
		builder.WriteString("[" + class + "]")
		rest = remainder
	}
}
