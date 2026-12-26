package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"strings"

	"sshc/internal/enginelog"
)

// defaultLogLines は、行数を指定しないときに出す行数である。直前の起動から今までが、たいてい収まる。
const defaultLogLines = 100

// maximumLogLines は、一度に出せる行数の上限である。enginelog.Recent が読むバイト数の上限に収まる数にする。
const maximumLogLines = 100_000

// logsRun は、`sshc logs` の 1 回の実行である。
type logsRun struct {
	lines       int
	environment commandEnvironment
	// journal は、サービスの engine のログを systemd の journal から読む。journal の無い OS では nil。
	journal engineJournalReader
}

// engineJournalReader は、journal にある engine のログの最後の行を返す。
type engineJournalReader func(ctx context.Context, lines int) (string, error)

// runLogs は、engine のログの最後の行を出す。engine には尋ねない。止まっているときと、起動に失敗し続けているときに
// こそ読むためである。どこから読んだかは、標準エラー出力へ出す。
func runLogs(ctx context.Context, run logsRun) int {
	if run.isLogInJournal(ctx) {
		return run.printJournal(ctx)
	}
	return run.printFile()
}

// isLogInJournal は、engine のログが、ファイルではなく journal にあるかを返す。登録されたサービスの engine だけが
// journal に書く。サービスを登録していても、その外で動く engine はファイルに書く。
func (run logsRun) isLogInJournal(ctx context.Context) bool {
	if run.journal == nil || run.environment.serviceManager == nil {
		return false
	}
	manager, err := run.environment.serviceManager(run.environment.home)
	if err != nil {
		return false
	}
	askCtx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()
	state, err := manager.Status(askCtx)
	if state != serviceInactive || err != nil {
		return state != serviceAbsent
	}
	// engine.lock は取らない。起動に失敗し続けているサービスの、次の起動を妨げるためである。
	_, err = verifiedHandoff(askCtx, run.environment.stateDir, run.environment.client)
	return err != nil
}

func (run logsRun) printJournal(ctx context.Context) int {
	stdout, stderr := run.environment.stdout, run.environment.stderr
	fmt.Fprintln(stderr, "sshc: reading the systemd journal of the sshc service")
	contents, err := run.journal(ctx, run.lines)
	if errors.Is(ctx.Err(), context.Canceled) {
		return exitInterrupted
	}
	if err != nil {
		fmt.Fprintf(stderr, "sshc: read the systemd journal: %v\n", err)
		return exitFailure
	}
	if contents == "" {
		fmt.Fprintln(stderr, "sshc: the journal has no lines from the sshc service")
	}
	return writeLog(stdout, contents)
}

func (run logsRun) printFile() int {
	stdout, stderr := run.environment.stdout, run.environment.stderr
	path := enginelog.Path(run.environment.stateDir)
	lines, err := enginelog.Recent(run.environment.stateDir, run.lines)
	if errors.Is(err, fs.ErrNotExist) {
		fmt.Fprintf(stderr, "sshc: there is no engine log at %s; an engine started with sshc engine writes its log to that terminal only\n", path)
		return exitFailure
	}
	if err != nil {
		fmt.Fprintf(stderr, "sshc: read the engine log: %v\n", err)
		return exitFailure
	}
	fmt.Fprintf(stderr, "sshc: reading %s\n", path)
	var output strings.Builder
	for _, line := range lines {
		output.WriteString(safeLogLine(line))
		output.WriteByte('\n')
	}
	return writeLog(stdout, output.String())
}

func writeLog(stdout io.Writer, contents string) int {
	if _, err := io.WriteString(stdout, contents); err != nil {
		return exitFailure
	}
	return 0
}

// logTab は、異常終了の記録（Go のスタックトレース）の字下げを、ほかの制御文字のように符号で出さないための空白である。
const logTab = "    "

// safeLogLine は、ログの1行を、ターミナルが制御の列として読まない形にする。
func safeLogLine(line string) string {
	return safeTerminalCell(strings.ReplaceAll(line, "\t", logTab))
}
