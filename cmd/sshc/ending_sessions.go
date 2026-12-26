package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
	"time"

	"sshc/internal/api"
	"sshc/internal/app"
)

// endingSessionsTimeout は、確認に出す一覧を待つ上限である。応答しない engine を起動し直すときにも使う
// コマンドなので、一覧のために確認を待たせ続けない。手元の engine は、ふつう 1 秒もかけずに答える。
const endingSessionsTimeout = 3 * time.Second

// endingSessionsReader は、home の engine が止まると終わるセッションを読む。
type endingSessionsReader func(ctx context.Context, home string) ([]api.TerminalSession, error)

// readEndingSessions は、home の engine で動いているセッションを返す。終わったセッションは、もう失うものが
// 無いので含めない。
func readEndingSessions(ctx context.Context, home string) ([]api.TerminalSession, error) {
	stateDir, err := app.StateDir(home)
	if err != nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(ctx, endingSessionsTimeout)
	defer cancel()
	engine, err := openEngineAPI(ctx, stateDir, &http.Client{Timeout: connectTimeout})
	if err != nil {
		return nil, err
	}
	defer func() { _ = engine.Close() }()
	listed, err := terminalSessions(ctx, engine)
	if err != nil {
		return nil, err
	}
	return runningSessions(listed.Sessions), nil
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

// writeEndingSessions は、engine が止まると終わるセッションを、進めてよいかを尋ねる前に出す。作業中と、答えを
// 待っているプログラムのあるセッションを先に並べる。動いているセッションが無いときと、一覧を読めないとき
// （engine の停止中、Vault のロック中）は何も出さない。止まると終わることは、計画の文が言っている。
func writeEndingSessions(ctx context.Context, stdout io.Writer, home string, read endingSessionsReader) {
	sessions, err := read(ctx, home)
	if err != nil || len(sessions) == 0 {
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
