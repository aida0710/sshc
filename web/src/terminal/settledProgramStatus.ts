import type { components } from "../api/schema";
import type { TerminalSession } from "../api/terminalSessions";
import { claudeCodeProgram } from "../conversation/conversationView";

type ProgramStatus = components["schemas"]["TerminalProgramStatus"];

// shellsStillRunning は、返事を終えた Claude Code が、バックグラウンドのシェルだけを残しているときに報告する文である
// （"1 shell still running"。2.1.358 で確認）。作業中の文はツールの説明から作られ、同じ言葉で終わることがあるので、
// 数で始まることまで見る。言い回しが変わると読めなくなり、作業中と出したままになる。
const shellsStillRunning = /^\d+ .*\bstill running$/u;

// onlyShellsStillRun は、作業中と報告している Claude Code が、依頼を終えていて、バックグラウンドのシェルだけを残して
// いるかを返す。status は、Claude Code 自身の記録（mainProgramStatus）である。
//
// エージェントが残っているときは、この文を報告しない。エージェントが終わると Claude Code が自分で続きを始めるので、
// 依頼はまだ終わっていない。
export function onlyShellsStillRun(status: ProgramStatus | undefined): boolean {
  return status?.app === claudeCodeProgram && status.state === "working" && shellsStillRunning.test(status.message ?? "");
}

// settledProgramStatus は、セッションのプログラムが、依頼に取り組んでいるか、終えたかを表す記録を返す。
//
// セッションの一覧の記録（programStatus）は、バックグラウンドのシェルが1つでも動いていれば、作業中になる。開発用の
// サーバーのように終わらないものを残すと、依頼を終えても作業中のままに見える。Claude Code では、残りがシェルだけなら、
// 依頼を終えた・止めたことのほうを返す。エージェントが残っていれば、Claude Code 自身が作業中と報告し続けるので、
// 作業中のまま返す。ほかのプログラムの子の記録は、何を表すかが分からないので、そのまま返す。
export function settledProgramStatus({ programStatus, mainProgramStatus }: Pick<TerminalSession, "programStatus" | "mainProgramStatus">): ProgramStatus | undefined {
  if (programStatus?.state !== "working" || mainProgramStatus?.app !== claudeCodeProgram) return programStatus;
  if (onlyShellsStillRun(mainProgramStatus)) return { ...mainProgramStatus, state: "done" };
  return mainProgramStatus.state === "working" ? programStatus : mainProgramStatus;
}
