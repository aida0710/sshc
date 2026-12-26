package main

import (
	"fmt"
	"strings"
)

// readNameOrAuto は、付ける名前か --auto（自動の名前に戻す）のどちらか一方を読む。word は、断る文で名前を呼ぶ語
// （title か name）である。names は、名前として書かれた引数で、"--" の前と後ろを区別せずに合わせて 1 つだけ受ける。
func readNameOrAuto(arguments commandArguments, word string, names []string) (name string, auto bool, err error) {
	auto = arguments.has("--auto")
	switch {
	case len(names) > 1:
		return "", false, fmt.Errorf("%s does not take %q", arguments.command, names[1])
	case auto && len(names) == 1:
		return "", false, fmt.Errorf("%s cannot combine a %s and --auto", arguments.command, word)
	case auto:
		return "", true, nil
	case len(names) == 0 || strings.TrimSpace(names[0]) == "":
		return "", false, fmt.Errorf("%s requires a non-empty %s or --auto", arguments.command, word)
	}
	return names[0], false, nil
}
