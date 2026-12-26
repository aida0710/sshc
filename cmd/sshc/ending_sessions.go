package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"

	"sshc/internal/api"
	"sshc/internal/app"
	"sshc/internal/terminal"
)

// endingSessionsTimeout は、確認に出す一覧を待つ上限である。応答しない engine を起動し直すときにも使う
// コマンドなので、一覧のために確認を待たせ続けない。手元の engine は、ふつう 1 秒もかけずに答える。
const endingSessionsTimeout = 3 * time.Second

// endingSessions は、engine が止まると終わるセッションである。
type endingSessions struct {
	running []api.TerminalSession
	// keptByRestart は、running のうち、engine が起動し直すだけなら残るシェルの ID である。
	keptByRestart []string
}

// endingSessionsReader は、home の engine が止まると終わるセッションを読む。
type endingSessionsReader func(ctx context.Context, home string) (endingSessions, error)

// readEndingSessions は、home の engine で動いているセッションを返す。終わったセッションは、もう失うものが
// 無いので含めない。
func readEndingSessions(ctx context.Context, home string) (endingSessions, error) {
	stateDir, err := app.StateDir(home)
	if err != nil {
		return endingSessions{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, endingSessionsTimeout)
	defer cancel()
	engine, err := openEngineAPI(ctx, stateDir, &http.Client{Timeout: connectTimeout})
	if err != nil {
		return endingSessions{}, err
	}
	defer func() { _ = engine.Close() }()
	listed, err := terminalSessions(ctx, engine)
	if err != nil {
		return endingSessions{}, err
	}
	var kept api.TerminalKeptShells
	if err := engine.getJSON(ctx, "/api/v1/terminal/kept-shells", &kept); err != nil {
		// 更新の前の、この操作を持たない engine は、シェルを残さない。読めなかったときも、終わるものとして出す。
		kept = api.TerminalKeptShells{}
	}
	return endingSessions{running: runningSessions(listed.Sessions), keptByRestart: kept.SessionIds}, nil
}

func runningSessions(sessions []api.TerminalSession) []api.TerminalSession {
	var running []api.TerminalSession
	for _, session := range sessions {
		if session.Exited == nil {
			running = append(running, session)
		}
	}
	return running
}

// writeEndingSessions は、終わるセッションを、進めてよいかを尋ねる前に出す。restarts なら、起動し直しても残る
// シェルは一覧から除いて、数だけを出す。どちらも無ければ何も出さない。
func writeEndingSessions(stdout io.Writer, sessions endingSessions, restarts bool) {
	ending := sessions.running
	if restarts {
		ending = slices.DeleteFunc(slices.Clone(ending), func(session api.TerminalSession) bool {
			return slices.Contains(sessions.keptByRestart, session.Id)
		})
	}
	writeSessionsThatEnd(stdout, ending)
	if kept := len(sessions.running) - len(ending); kept > 0 {
		fmt.Fprintf(stdout, "sshc: local shells that stay open when the engine restarts: %d\n", kept)
	}
}

// writeSessionsThatEnd は、作業中と、答えを待っているプログラムのあるセッションを先に並べる。
func writeSessionsThatEnd(stdout io.Writer, sessions []api.TerminalSession) {
	if len(sessions) == 0 {
		return
	}
	sort.SliceStable(sessions, func(i, j int) bool {
		return unfinishedProgram(sessions[i]) != "" && unfinishedProgram(sessions[j]) == ""
	})
	// 更新は、サービスの外の engine を止めない。どの操作でも正しいよう、いつ終わるかは engine が止まるときと書く。
	fmt.Fprintf(stdout, "sshc: terminals running now, which end when the engine stops (%d):\n", len(sessions))
	rows := make([][2]string, 0, len(sessions))
	for _, session := range sessions {
		rows = append(rows, [2]string{"  " + endingSessionName(session), endingSessionDetail(session)})
	}
	writeAlignedRows(stdout, rows)
}

// endingSessionName は、画面のセッションの一覧に出ている名前である。
func endingSessionName(session api.TerminalSession) string {
	if session.Presentation != nil && session.Presentation.DisplayTitle != "" {
		return session.Presentation.DisplayTitle
	}
	return dash(session.Title)
}

// endingSessionDetail は、接続先と、まだ終わっていないプログラムの状態である。
func endingSessionDetail(session api.TerminalSession) string {
	destination := "local shell"
	if session.Alias != nil {
		destination = *session.Alias
	}
	if program := unfinishedProgram(session); program != "" {
		return strings.Join([]string{destination, program}, ", ")
	}
	return destination
}

// unfinishedProgram は、作業中か、ユーザーの答えを待っているプログラムを「Claude Code is working」の形で返す。
// 状態を報告したプログラムが無いか、もう終えていれば空である。
func unfinishedProgram(session api.TerminalSession) string {
	status := session.ProgramStatus
	if status == nil {
		return ""
	}
	program := "a program"
	if status.App != nil && *status.App != "" {
		program = *status.App
		if name := terminal.ResumableProgramName(program); name != "" {
			program = name
		}
	}
	switch status.State {
	case api.TerminalProgramStatusStateWorking:
		return program + " is working"
	case api.TerminalProgramStatusStateBlocked:
		return program + " is waiting for an answer"
	default:
		return ""
	}
}
