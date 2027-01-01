import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { KeyBarKey } from "../keybar/keySequences";
import { useOptionAnswer } from "./useOptionAnswer";

const permissionScreen = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../../../internal/terminal/testdata/claude_code_prompts/permission/bash-2.1.357-80x24.txt"), "utf8");
const rule = "─".repeat(60);
const closedScreen = [rule, "❯ ", rule].join("\n");
const ownAnswerNumber = 3;

// claudeCodeStandIn は、Red と Blue から選ぶ問いを出している Claude Code の代わりである。chosen は ❯ のある選択肢の番号、
// typed は自分で書く欄に打ってある文である。holdsArrows なら、↑・↓ は欄の中を動くだけで、❯ を移さない。
function claudeCodeStandIn({ chosen = 1, typed = "", holdsArrows = false } = {}) {
  const sent: string[] = [];
  const answers: string[] = [];
  let at = chosen;
  let other: string | null = null;
  const labels = () => ["Red", "Blue", typed === "" ? "Type something else" : typed];
  const question = () => [rule, " Ask · Color", "", " Which color?", ...labels().map((label, index) => ` ${index + 1 === at ? "❯" : " "} ${index + 1}. ${label}`), "", " esc to cancel"].join("\n");
  const receive: Partial<Record<string, () => void>> = {
    ArrowUp: () => { if (!holdsArrows) at -= 1; },
    ArrowDown: () => { if (!holdsArrows) at += 1; },
    Enter: () => {
      answers.push(labels()[at - 1]!);
      other = closedScreen;
    },
  };
  return {
    sent,
    answers,
    // show は、問いの代わりに別の画面を出す。
    show: (text: string) => { other = text; },
    terminal: {
      screen: {
        // 描き直しは、キーを送ったあとに来る。
        redrawn: async (_limitMs: number, until: () => boolean) => {
          await Promise.resolve();
          return until();
        },
        shownText: () => other ?? question(),
      },
      sendKey: ({ key }: KeyBarKey) => {
        sent.push(key ?? "");
        receive[key ?? ""]?.();
      },
    },
  };
}

function renderAnswer({ terminal }: ReturnType<typeof claudeCodeStandIn>) {
  const onStuck = vi.fn();
  const { result } = renderHook(() => useOptionAnswer({ ...terminal, askedVersion: 1, onStuck }));
  return { press: (index: number, label: string) => act(async () => { result.current(index, label); }), onStuck };
}

describe("useOptionAnswer", () => {
  it.each([
    { state: "開いたばかりで、2番目を押す", standIn: { chosen: 1, typed: "" }, index: 1, label: "Blue", keys: ["ArrowDown", "Enter"] },
    { state: "❯ を2番目へ動かしてあり、1番目を押す", standIn: { chosen: 2, typed: "" }, index: 0, label: "Red", keys: ["ArrowUp", "Enter"] },
    { state: "❯ を2番目へ動かしてあり、2番目を押す", standIn: { chosen: 2, typed: "" }, index: 1, label: "Blue", keys: ["Enter"] },
    { state: "自分で書く欄に打ちかけてあり、1番目を押す", standIn: { chosen: ownAnswerNumber, typed: "green" }, index: 0, label: "Red", keys: ["ArrowUp", "ArrowUp", "Enter"] },
  ])("ターミナルの ❯ がどこにあっても、押した選択肢で答える（$state）", async ({ standIn, index, label, keys }) => {
    const claudeCode = claudeCodeStandIn(standIn);
    const { press, onStuck } = renderAnswer(claudeCode);
    await press(index, label);
    expect(claudeCode.answers).toEqual([label]);
    expect(claudeCode.sent).toEqual(keys);
    expect(onStuck).not.toHaveBeenCalled();
  });

  it("❯ が選択肢へ移らなければ、打ちかけの文で答えずに、ターミナルで答えてもらう", async () => {
    const claudeCode = claudeCodeStandIn({ chosen: ownAnswerNumber, typed: "green", holdsArrows: true });
    const { press, onStuck } = renderAnswer(claudeCode);
    await press(0, "Red");
    expect(claudeCode.answers).toEqual([]);
    expect(onStuck).toHaveBeenCalledOnce();
  });

  it("問いが閉じて許可の確認が出ていれば、キーを1つも送らない", async () => {
    const claudeCode = claudeCodeStandIn();
    const { press, onStuck } = renderAnswer(claudeCode);
    claudeCode.show(permissionScreen);
    await press(0, "Red");
    expect(claudeCode.sent).toEqual([]);
    expect(onStuck).toHaveBeenCalledOnce();
  });

  it("違う問いに替わっていれば、その問いに答えない", async () => {
    const claudeCode = claudeCodeStandIn();
    const { press, onStuck } = renderAnswer(claudeCode);
    await press(0, "Small");
    expect(claudeCode.answers).toEqual([]);
    expect(onStuck).toHaveBeenCalledOnce();
  });

  it("答えたあと、カードが消えるまでに押しても、キーを送らず、答えられなかったとも知らせない", async () => {
    const claudeCode = claudeCodeStandIn();
    const { press, onStuck } = renderAnswer(claudeCode);
    await press(0, "Red");
    await press(1, "Blue");
    expect(claudeCode.sent).toEqual(["Enter"]);
    expect(onStuck).not.toHaveBeenCalled();
  });
});
