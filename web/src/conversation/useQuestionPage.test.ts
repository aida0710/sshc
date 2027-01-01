import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { KeyBarKey } from "../keybar/keySequences";
import { useQuestionPage } from "./useQuestionPage";

const rule = "─".repeat(60);
const pages = {
  color: [rule, " Ask  Color   Sizes   Submit", " Which color?", " ❯ 1. Red", "      About red", "   2. Blue", "      About blue", "   3. Type something else", " esc to cancel"],
  colorOnOwnAnswer: [rule, " Ask  Color   Sizes   Submit", " Which color?", "   1. Red", "      About red", "   2. Blue", "      About blue", " ❯ 3. Type something else", " esc to cancel"],
  sizes: [rule, " Ask  Color ✔   Sizes   Submit", " Which sizes?", " ❯ 1. [ ] Small", "   2. [ ] Large", "   3. [ ] Type something else", "      Next", " esc to cancel"],
  sizesChosen: [rule, " Ask  Color ✔   Sizes ✔   Submit", " Which sizes?", " ❯ 1. [ ] Small", "   2. [✔] Large", "   3. [ ] Type something else", "      Next", " esc to cancel"],
  review: [rule, " Ask  Color ✔   Sizes ✔   Submit", " Color:  Blue", " Sizes:  Large", " ❯ 1. Submit answers", "   2. Cancel", " esc to cancel"],
  closed: [rule, "❯ ", rule],
};

// claudeCodeStandIn は、キーを受け取ると次のページを描く、Claude Code の代わりである。redraws が false なら、描き直さない。
function claudeCodeStandIn(first: readonly string[], moves: Record<string, readonly string[]>, { redraws = true } = {}) {
  let shown = first;
  const sent: string[] = [];
  const watchers = new Set<() => void>();
  const draw = (next: readonly string[]) => { shown = next; watchers.forEach((watch) => watch()); };
  const receive = (key: string) => {
    sent.push(key);
    if (redraws && moves[key] !== undefined) draw(moves[key]);
  };
  const screen = {
    redrawn: async (_limitMs: number, until: () => boolean) => { await Promise.resolve(); await Promise.resolve(); return until(); },
    watchRedraws: (watch: () => void) => { watchers.add(watch); return () => watchers.delete(watch); },
    shownText: () => shown.join("\n"),
    columns: () => 60,
  };
  return { sent, draw, screen, change: (next: readonly string[]) => { shown = next; }, sendInput: receive, sendKey: ({ key }: KeyBarKey) => receive(key ?? "") };
}

function renderPage(claudeCode: ReturnType<typeof claudeCodeStandIn>, asking = true) {
  const { result, rerender } = renderHook((props: { asking: boolean }) => useQuestionPage({ ...claudeCode, ...props }), { initialProps: { asking } });
  return { control: () => result.current, rerender };
}

describe("useQuestionPage", () => {
  it("問いを1つずつ選んで進み、最後のページで答えを送る", async () => {
    const claudeCode = claudeCodeStandIn(pages.color, { "2": pages.sizes });
    const { control } = renderPage(claudeCode);
    expect(control().page).toMatchObject({ kind: "question", text: "Which color?" });
    await act(async () => { control().choose(1); });
    expect(control().page).toMatchObject({ kind: "question", text: "Which sizes?", multiSelect: true });

    act(() => claudeCode.draw(pages.sizesChosen));
    expect(control().page).toMatchObject({ options: [{ chosen: false }, { chosen: true }] });
    await act(async () => { control().next(); });
    act(() => claudeCode.draw(pages.review));
    expect(control().page).toMatchObject({ kind: "review", answers: ["Color:  Blue", "Sizes:  Large"] });
    await act(async () => { control().submit(); });
    expect(claudeCode.sent).toEqual(["2", "ArrowRight", "1"]);
  });

  it("❯ が自分で書く欄にあれば、番号が文字として入らないよう、選択肢へ移してから番号を送る", async () => {
    const claudeCode = claudeCodeStandIn(pages.colorOnOwnAnswer, { ArrowUp: pages.color, "1": pages.sizes });
    const { control } = renderPage(claudeCode);
    await act(async () => { control().choose(0); });
    expect(claudeCode.sent).toEqual(["ArrowUp", "ArrowUp", "1"]);
    expect(control().page).toMatchObject({ text: "Which sizes?" });
  });

  it("押したときに画面が別のページに替わっていれば、キーを送らず、いまのページを出す", async () => {
    const claudeCode = claudeCodeStandIn(pages.color, {});
    const { control } = renderPage(claudeCode);
    claudeCode.change(pages.sizes);
    await act(async () => { control().choose(0); });
    expect(claudeCode.sent).toEqual([]);
    expect(control().page).toMatchObject({ text: "Which sizes?" });
  });

  it("問いが閉じたあとに押しても、キーを送らない", async () => {
    const claudeCode = claudeCodeStandIn(pages.review, {});
    const { control } = renderPage(claudeCode);
    claudeCode.change(pages.closed);
    await act(async () => { control().submit(); });
    expect(claudeCode.sent).toEqual([]);
    expect(control().page).toBeNull();
  });

  it("画面が変わるのを待っているあいだに続けて押しても、1回だけ送る", async () => {
    const claudeCode = claudeCodeStandIn(pages.color, {}, { redraws: false });
    const { control } = renderPage(claudeCode);
    await act(async () => { control().choose(0); control().choose(0); });
    expect(claudeCode.sent).toEqual(["1"]);
  });

  it("問いを出していると報告していないあいだは、画面を読まない", () => {
    expect(renderPage(claudeCodeStandIn(pages.color, {}), false).control().page).toBeNull();
  });
});
