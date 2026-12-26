package main

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"strconv"
)

var defaultJournalctlCandidates = []string{"/usr/bin/journalctl", "/bin/journalctl"}

// serviceJournalMessages は、journal から読む、systemd がサービスについて書いた行の MESSAGE_ID である。強制終了された
// engine は自分では何も書けないので、systemd の行が要る。残ったプロセスについての警告は、再起動のたびにシェルの数だけ
// 出るので含めない。
var serviceJournalMessages = []string{
	"39f53479d3a045ac8e11786248231fbf", // 起動した
	"be02cf6855d2428ba40df7e9d022f03d", // 起動できなかった
	"9d1aaa27d60140bd96365438aad20286", // 停止した
	"98e322203f7a4ed290d09fe03c09fe15", // engine が、エラーかシグナルで終わった
	"d9b373ed55a64feb8242e02dbe79a49c", // サービスが失敗した理由
	"fe6faa94e7774663a0da52717891d8ef", // メモリ不足でプロセスが強制終了された
}

// systemEngineJournal は、この OS で、サービスの engine のログを読む手段を返す。
func systemEngineJournal() engineJournalReader { return readEngineJournal }

func readEngineJournal(ctx context.Context, lines int) (string, error) {
	journalctl, err := resolveServiceTool("journalctl", defaultJournalctlCandidates, exec.LookPath, os.Stat)
	if err != nil {
		return "", err
	}
	result, err := osServiceCommandRunner{path: journalctl}.Run(ctx, engineJournalArguments(lines)...)
	if err != nil {
		return "", err
	}
	if result.ExitCode != 0 {
		return "", fmt.Errorf("journalctl exited with code %d: %s", result.ExitCode, safeTerminalCell(string(result.Output)))
	}
	return string(result.Output), nil
}

// engineJournalArguments は、journalctl の引数を返す。サービスの cgroup には、ターミナルの中のプログラムもいて、その行も
// サービスの行として journal に入る。engine の行だけを読むために、コマンドの名前で絞る。--quiet が無いと、古い
// journalctl は「-- Logs begin at …」の見出しを、ログの行と同じ標準出力へ書く。
func engineJournalArguments(lines int) []string {
	arguments := []string{
		"--user", "--quiet", "--no-pager", "--output=short-iso", "--no-hostname", "--lines=" + strconv.Itoa(lines),
		"_SYSTEMD_USER_UNIT=" + serviceUnitName, "_COMM=sshc",
		"+", "USER_UNIT=" + serviceUnitName,
	}
	for _, message := range serviceJournalMessages {
		arguments = append(arguments, "MESSAGE_ID="+message)
	}
	return arguments
}
