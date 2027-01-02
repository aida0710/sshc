import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { activityRowKey } from "./sessionActivity";
import { numberedTitle, sessionNumbers } from "./sessionNumbers";

type Presentation = NonNullable<TerminalSession["presentation"]>;

// shellIn は、directory で待っているローカルシェルである。startedAtMinute は、シェルが動き始めた分。
function shellIn(directory: string, { id, startedAtMinute }: { id: string; startedAtMinute: number }): TerminalSession {
  return {
    id, kind: "shell", workspaceId: "default", title: "bash", state: "connected", problem: "",
    startedAt: new Date(Date.UTC(2027, 0, 2, 9, startedAtMinute)).toISOString(),
    presentation: { displayTitle: `bash ${directory}`, titleSource: "program", titlePinned: false, program: "bash", directory },
  };
}

function onConnection(alias: string, session: TerminalSession): TerminalSession {
  return { ...session, kind: "ssh", alias };
}

function named(session: TerminalSession, presentation: Presentation): TerminalSession {
  return { ...session, presentation };
}

// numbersOf は、1つの sshc エンジンのセッションの番号を、一覧の順に返す。番号の付かないものは null。
function numbersOf(sessions: readonly TerminalSession[]): (number | null)[] {
  const numbers = sessionNumbers([{ runTarget: null, sessions }]);
  return sessions.map((session) => numbers.get(activityRowKey({ runTarget: null, session })) ?? null);
}

describe("sessionNumbers", () => {
  it("同じフォルダのローカルシェルが3つあると、2つ目から番号が付く", () => {
    expect(numbersOf([
      shellIn("~", { id: "a", startedAtMinute: 1 }),
      shellIn("~", { id: "b", startedAtMinute: 2 }),
      shellIn("~", { id: "c", startedAtMinute: 3 }),
    ])).toEqual([null, 2, 3]);
  });

  it("一覧を並べ替えても、シェルの開始が早いものから数える", () => {
    expect(numbersOf([
      shellIn("~", { id: "a", startedAtMinute: 9 }),
      shellIn("~", { id: "b", startedAtMinute: 5 }),
      shellIn("~", { id: "c", startedAtMinute: 7 }),
    ])).toEqual([3, null, 2]);
  });

  it("同じ時刻に始まったシェルは、一覧の順が変わっても同じ番号になる", () => {
    const first = shellIn("~", { id: "a", startedAtMinute: 1 });
    const second = shellIn("~", { id: "b", startedAtMinute: 1 });
    expect(numbersOf([first, second])).toEqual([null, 2]);
    expect(numbersOf([second, first])).toEqual([2, null]);
  });

  it("名前か接続先が違うセッションには、番号が付かない", () => {
    expect(numbersOf([
      shellIn("~", { id: "a", startedAtMinute: 1 }),
      shellIn("~/src", { id: "b", startedAtMinute: 2 }),
      onConnection("pelican", shellIn("~", { id: "c", startedAtMinute: 3 })),
      onConnection("dunlin", shellIn("~", { id: "d", startedAtMinute: 4 })),
    ])).toEqual([null, null, null, null]);
  });

  it("同じ接続先で開いたセッションは、名前が接続名のままでも番号が付く", () => {
    const connectionName: Presentation = { displayTitle: "pelican", titleSource: "connection", titlePinned: false };
    expect(numbersOf([
      named(onConnection("pelican", shellIn("~", { id: "a", startedAtMinute: 1 })), connectionName),
      named(onConnection("pelican", shellIn("~", { id: "b", startedAtMinute: 2 })), connectionName),
    ])).toEqual([null, 2]);
  });

  it("前面のプログラムを読めないローカルシェルも、シェルの名前が同じなら番号が付く", () => {
    const shellName: Presentation = { displayTitle: "PowerShell", titleSource: "fallback", titlePinned: false };
    expect(numbersOf([
      named(shellIn("~", { id: "a", startedAtMinute: 1 }), shellName),
      named(shellIn("~", { id: "b", startedAtMinute: 2 }), shellName),
    ])).toEqual([null, 2]);
  });

  it("ユーザーが付けた名前には番号が付かず、同じ名前のほかのセッションの番号にも数えない", () => {
    const byUser: Presentation = { displayTitle: "bash ~", titleSource: "user", titlePinned: true };
    expect(numbersOf([
      named(shellIn("~", { id: "a", startedAtMinute: 1 }), byUser),
      named(shellIn("~", { id: "b", startedAtMinute: 2 }), byUser),
      shellIn("~", { id: "c", startedAtMinute: 3 }),
      shellIn("~", { id: "d", startedAtMinute: 4 }),
    ])).toEqual([null, null, null, 2]);
  });

  it("シェルやプログラムが送った名前には、番号が付かない", () => {
    const sent: Presentation = { displayTitle: "deploy", titleSource: "terminal", titlePinned: false, program: "bash" };
    expect(numbersOf([
      named(shellIn("~", { id: "a", startedAtMinute: 1 }), sent),
      named(shellIn("~", { id: "b", startedAtMinute: 2 }), sent),
    ])).toEqual([null, null]);
  });

  it("ほかの sshc エンジンのセッションとは、別々に数える", () => {
    const here = [shellIn("~", { id: "a", startedAtMinute: 1 })];
    const onPelican = [shellIn("~", { id: "a", startedAtMinute: 2 }), shellIn("~", { id: "b", startedAtMinute: 3 })];
    const numbers = sessionNumbers([{ runTarget: null, sessions: here }, { runTarget: "pelican", sessions: onPelican }]);

    expect([...numbers]).toEqual([[activityRowKey({ runTarget: "pelican", session: onPelican[1]! }), 2]]);
  });
});

describe("numberedTitle", () => {
  it("番号があれば名前の後ろに付け、無ければ名前のままにする", () => {
    expect(numberedTitle("bash ~", 2)).toBe("bash ~ 2");
    expect(numberedTitle("bash ~", undefined)).toBe("bash ~");
  });
});
