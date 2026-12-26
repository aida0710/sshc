package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	"sshc/internal/enginelog"
	"sshc/internal/platform/windowsacl/acltest"
)

// logsMachine は、`sshc logs` を実行するマシンである。
type logsMachine struct {
	// service は、登録されたサービスの状態である。
	service serviceState
	// engineAnswers は、engine が動いていて応答することを表す。
	engineAnswers bool
	// file は engine.log の中身である。空なら作らない。
	file           string
	isJournalEmpty bool
	// journalError は、journal を読んだときの失敗である。
	journalError error
}

type logsAnswer struct {
	code           int
	stdout, stderr string
}

const (
	journalLine = "from the journal"
	fileLine    = "from the file"
)

func (machine logsMachine) printLogs(t *testing.T, lines int) logsAnswer {
	t.Helper()
	stateDir := t.TempDir()
	if machine.file != "" {
		acltest.WritePrivateFile(t, enginelog.Path(stateDir), []byte(machine.file))
	}
	client := &http.Client{Transport: testHTTPTransport(func(*http.Request) (*http.Response, error) {
		return nil, errors.New("connection refused")
	})}
	if machine.engineAnswers {
		writeTestHandoff(t, stateDir, backgroundTestURL)
		client = backgroundTestClient(func(response http.ResponseWriter, _ *http.Request) {
			io.WriteString(response, validEngineStatus())
		})
	}
	var stdout, stderr strings.Builder
	code := runLogs(context.Background(), logsRun{
		lines: lines,
		environment: commandEnvironment{
			home: t.TempDir(), stateDir: stateDir, client: client, stdout: &stdout, stderr: &stderr,
			serviceManager: func(string) (engineServiceManager, error) {
				return &fakeServiceManager{state: machine.service}, nil
			},
		},
		journal: func(_ context.Context, asked int) (string, error) {
			if machine.isJournalEmpty {
				return "", nil
			}
			return fmt.Sprintf("%s, %d lines\n", journalLine, asked), machine.journalError
		},
	})
	return logsAnswer{code: code, stdout: stdout.String(), stderr: stderr.String()}
}

func TestLogsComeFromWhereTheEngineWritesThem(t *testing.T) {
	for name, scenario := range map[string]struct {
		machine logsMachine
		want    string
	}{
		"サービスで動いている":              {logsMachine{service: serviceActive, engineAnswers: true}, journalLine},
		"サービスが止まっている、起動に失敗し続けている": {logsMachine{service: serviceInactive}, journalLine},
		"サービスを登録したが、その外で動いている":    {logsMachine{service: serviceInactive, engineAnswers: true}, fileLine},
		"手書きのサービス":                {logsMachine{service: serviceUnmanaged}, journalLine},
		"サービスの登録が無い":              {logsMachine{service: serviceAbsent, engineAnswers: true}, fileLine},
		"サービスの登録が無く、止まっている":       {logsMachine{service: serviceAbsent}, fileLine},
	} {
		t.Run(name, func(t *testing.T) {
			scenario.machine.file = fileLine + "\n"
			answer := scenario.machine.printLogs(t, 7)
			if answer.code != 0 || !strings.Contains(answer.stdout, scenario.want) {
				t.Fatalf("answer = %+v, want %q", answer, scenario.want)
			}
			if !strings.Contains(answer.stderr, "reading") {
				t.Fatalf("the source is not named: %q", answer.stderr)
			}
		})
	}
}

func TestLogsPrintOnlyTheLinesAskedForToStandardOutput(t *testing.T) {
	answer := logsMachine{file: "first\nsecond\nthird\n"}.printLogs(t, 2)
	if answer.code != 0 || answer.stdout != "second\nthird\n" {
		t.Fatalf("answer = %+v", answer)
	}
}

func TestLogsDoNotLetALineControlTheTerminal(t *testing.T) {
	answer := logsMachine{file: "\x1b]0;title\a\n\tmain.go:12\n"}.printLogs(t, 2)
	if strings.ContainsAny(answer.stdout, "\x1b\a") || !strings.Contains(answer.stdout, "\n    main.go:12\n") {
		t.Fatalf("stdout = %q", answer.stdout)
	}
}

func TestLogsSayWhereTheLogWouldBeWhenThereIsNone(t *testing.T) {
	answer := logsMachine{}.printLogs(t, 2)
	if answer.code != exitFailure || answer.stdout != "" || !strings.Contains(answer.stderr, enginelog.FileName) {
		t.Fatalf("answer = %+v", answer)
	}
}

func TestLogsReportAJournalThatCannotBeRead(t *testing.T) {
	answer := logsMachine{service: serviceActive, journalError: errors.New("journalctl not found")}.printLogs(t, 2)
	if answer.code != exitFailure || !strings.Contains(answer.stderr, "journalctl not found") {
		t.Fatalf("answer = %+v", answer)
	}
}

func TestLogsSayWhenTheJournalHasNoLines(t *testing.T) {
	answer := logsMachine{service: serviceActive, isJournalEmpty: true}.printLogs(t, 2)
	if answer.code != 0 || answer.stdout != "" || !strings.Contains(answer.stderr, "no lines") {
		t.Fatalf("answer = %+v", answer)
	}
}

func TestLogsTakeANumberOfLines(t *testing.T) {
	for _, scenario := range []struct {
		arguments string
		want      int
	}{{"", defaultLogLines}, {"-n 5", 5}, {"--lines 5", 5}, {"--lines=5", 5}} {
		called, err := parseInvocation(append([]string{"sshc", "logs"}, strings.Fields(scenario.arguments)...))
		if err != nil || called.Kind != invocationLogs || called.Lines != scenario.want {
			t.Errorf("sshc logs %s = %+v, %v", scenario.arguments, called, err)
		}
	}
	for _, arguments := range []string{"-n 0", "-n x", "-n 100001", "-n", "pelican"} {
		if called, err := parseInvocation(append([]string{"sshc", "logs"}, strings.Fields(arguments)...)); err == nil {
			t.Errorf("sshc logs %s was accepted: %+v", arguments, called)
		}
	}
}
