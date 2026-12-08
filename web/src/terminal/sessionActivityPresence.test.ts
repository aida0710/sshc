import { describe, expect, it } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { ActivityGroup, ActivityGroupRows, ActivitySession } from "./sessionActivity";
import { firstShownGroups, nextShownGroups, withoutLeftRows, type ShownActivityGroup } from "./sessionActivityPresence";

function entry(id: string): ActivitySession {
  const session: TerminalSession = { id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "" };
  return { session, runTarget: null, workspaceName: "Main", unread: false, programStatus: null };
}

function groups(...layout: [ActivityGroup, string[]][]): ActivityGroupRows[] {
  return layout.map(([group, ids]) => ({ group, entries: ids.map(entry) }));
}

// 出している形を、まとまりと行の id と印（+ は出る途中、- は消える途中）で書く。
function shape(shown: readonly ShownActivityGroup[]): string[] {
  return shown.map(({ group, rows, entering, leaving }) =>
    `${entering ? "+" : ""}${leaving ? "-" : ""}${group}: ${rows.map((row) => `${row.entering ? "+" : ""}${row.leaving ? "-" : ""}${row.entry.session.id}`).join(" ")}`);
}

describe("状態ごとの並びの出入り", () => {
  it("出し始めた一覧の行には、出る動きを付けない", () => {
    expect(shape(firstShownGroups(groups(["working", ["r100", "mirage"]])))).toEqual(["working: r100 mirage"]);
  });

  it("新しく出た行とまとまりには、出る動きを付ける", () => {
    const before = firstShownGroups(groups(["working", ["r100"]]));

    const after = nextShownGroups(before, groups(["blocked", ["pelican"]], ["working", ["r100", "mirage"]]));

    expect(shape(after)).toEqual(["+blocked: +pelican", "working: r100 +mirage"]);
  });

  it("ほかのまとまりへ移った行は、消えずに移った先に出る", () => {
    const before = firstShownGroups(groups(["blocked", ["pelican"]], ["working", ["r100"]]));

    const after = nextShownGroups(before, groups(["working", ["r100", "pelican"]]));
    // 行の無くなったまとまりは、見出しが消える動きのあいだだけ残る。
    expect(shape(after)).toEqual(["-blocked: ", "working: r100 pelican"]);

    expect(shape(withoutLeftRows(after, new Set(["group:blocked"])))).toEqual(["working: r100 pelican"]);
  });

  it("無くなった行は、消える動きが終わるまで前の位置に残る", () => {
    const before = firstShownGroups(groups(["working", ["r100", "mirage", "pelican"]]));

    const leaving = nextShownGroups(before, groups(["working", ["r100", "pelican"]]));
    expect(shape(leaving)).toEqual(["working: r100 -mirage pelican"]);

    expect(shape(withoutLeftRows(leaving, new Set([`\nmirage`])))).toEqual(["working: r100 pelican"]);
  });

  it("行が全部消えたまとまりは、行と一緒に消える", () => {
    const before = firstShownGroups(groups(["done", ["dunlin"]], ["working", ["r100"]]));

    const leaving = nextShownGroups(before, groups(["working", ["r100"]]));
    expect(shape(leaving)).toEqual(["-done: -dunlin", "working: r100"]);

    expect(shape(withoutLeftRows(leaving, new Set([`\ndunlin`, "group:done"])))).toEqual(["working: r100"]);
  });

  it("消える途中でまた出た行は、消えるのをやめる", () => {
    const before = firstShownGroups(groups(["working", ["r100", "mirage"]]));
    const leaving = nextShownGroups(before, groups(["working", ["r100"]]));

    expect(shape(nextShownGroups(leaving, groups(["working", ["r100", "mirage"]])))).toEqual(["working: r100 mirage"]);
  });
});
