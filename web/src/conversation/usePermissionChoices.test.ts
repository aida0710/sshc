import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePermissionChoices } from "./usePermissionChoices";

const fetchPrompt = [
  " Do you want to allow Claude to fetch this content?",
  " ❯ 1. Yes",
  "   2. Yes, and don't ask again for example.com",
  "   3. No, and tell Claude what to do differently (esc)",
].join("\n");
const planFeedback = [
  " Would you like to proceed?",
  " ❯ 1. Yes, and use auto mode",
  "   2. Yes, manually approve edits",
  "   3. Tell Claude what to change",
].join("\n");

type RedrawWaiter = { settle: (redrawn: boolean) => void; until: () => boolean };

// screenStandIn は、送ったキーを覚え、show を呼ぶとその画面を描いたことにするターミナルである。描いた画面で条件が
// 合った待ちは終わり、合わない待ちは待ち続ける。redrawn: false は、合う描き直しが来ないまま待ちの上限が来たことを表す。
// paint は、画面だけを変え、描き直しをまだ知らせていない瞬間を作る。
function screenStandIn(initial: string) {
  const sent: string[] = [];
  let shown = initial;
  let waiters: RedrawWaiter[] = [];
  const watchers = new Set<() => void>();
  return {
    sent,
    screen: {
      redrawn: (_limitMs: number, until: () => boolean) => new Promise<boolean>((settle) => { waiters.push({ settle, until }); }),
      watchRedraws: (onRedrawn: () => void) => {
        watchers.add(onRedrawn);
        return () => { watchers.delete(onRedrawn); };
      },
      shownText: () => shown,
      columns: () => 80,
    },
    sendInput: (text: string) => { sent.push(text); },
    paint: (text: string) => { shown = text; },
    show: async (text: string, { redrawn = true } = {}) => {
      shown = text;
      await act(async () => {
        const waiting = waiters;
        waiters = [];
        for (const waiter of waiting) {
          if (!redrawn) waiter.settle(false);
          else if (waiter.until()) waiter.settle(true);
          else waiters.push(waiter);
        }
        if (redrawn) for (const watcher of watchers) watcher();
        await Promise.resolve();
      });
    },
  };
}

function renderChoices(terminal: Pick<ReturnType<typeof screenStandIn>, "screen" | "sendInput">, askedVersion: number | null = 1) {
  const onStillOpen = vi.fn();
  const hook = renderHook(({ version }) => usePermissionChoices({ screen: terminal.screen, askedVersion: version, sendInput: terminal.sendInput, onStillOpen }), {
    initialProps: { version: askedVersion },
  });
  return { ...hook, onStillOpen };
}

afterEach(() => { vi.useRealTimers(); });

describe("usePermissionChoices", () => {
  it("確認が出ているあいだ、画面の選択肢を読む", async () => {
    const { result } = renderChoices(screenStandIn(fetchPrompt));
    await waitFor(() => expect(result.current.options).toEqual(["Yes", "Yes, and don't ask again for example.com", "No, and tell Claude what to do differently (esc)"]));
  });

  it("選択肢が同じでも、押す前に許可するものが替わっていれば、番号を送らず、いまの中身を出す", async () => {
    const promptFor = (command: string) => ["─".repeat(40), " Bash command", ` │ ${command}`, " Do you want to proceed?", " ❯ 1. Yes", "   2. No"].join("\n");
    const terminal = screenStandIn(promptFor("npm test"));
    const { result } = renderChoices(terminal);
    await waitFor(() => expect(result.current.subject).toEqual({ text: "Bash command\n│ npm test", cut: false }));
    terminal.paint(promptFor("npm publish"));
    act(() => result.current.choose(0));
    expect(terminal.sent).toEqual([]);
    expect(result.current.subject?.text).toContain("npm publish");
  });

  it("確認の報告が画面より先に届いたら、選択肢が描かれるのを待って読む", async () => {
    const terminal = screenStandIn("● Fetch(https://example.com/)");
    const { result } = renderChoices(terminal);
    expect(result.current.options).toBe("reading");
    await terminal.show(fetchPrompt);
    await waitFor(() => expect(result.current.options).toHaveLength(3));
  });

  it("画面が描かれても選択肢を読めないままなら、読めないと決める", async () => {
    vi.useFakeTimers();
    const terminal = screenStandIn("   3. No, and tell Claude what to do differently (esc)");
    const { result } = renderChoices(terminal);
    expect(result.current.options).toBe("reading");
    act(() => { vi.runAllTimers(); });
    expect(result.current.options).toBe("unreadable");
    // あとから読めるようになったら（ペインを広げた）、選択肢で答えられる。
    await terminal.show(fetchPrompt);
    expect(result.current.options).toHaveLength(3);
  });

  it("画面がまだ何も描かれていないあいだは、読めないと決めない", async () => {
    vi.useFakeTimers();
    const terminal = screenStandIn("\n\n");
    const { result } = renderChoices(terminal);
    act(() => { vi.runAllTimers(); });
    expect(result.current.options).toBe("reading");
    await terminal.show(fetchPrompt);
    expect(result.current.options).toHaveLength(3);
  });

  it("選んだ選択肢の番号のキーを送り、確認が閉じるまで選び直させない", async () => {
    const terminal = screenStandIn(fetchPrompt);
    const { result, onStillOpen } = renderChoices(terminal);
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    act(() => result.current.choose(1));
    act(() => result.current.choose(0));
    expect(terminal.sent).toEqual(["2"]);
    expect(result.current.choosing).toBe(true);
    await terminal.show("● Fetch(https://example.com/)");
    expect(result.current.choosing).toBe(false);
    expect(onStillOpen).not.toHaveBeenCalled();
  });

  it("文で答える選択肢を選び、確認がその選択肢で文を待つと、すぐターミナルで続けてもらう", async () => {
    const terminal = screenStandIn(planFeedback);
    const { result, onStillOpen } = renderChoices(terminal);
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    act(() => result.current.choose(2));
    // Claude Code 2.1.357 は、番号を受け取ると、その選択肢に印を移し、確認を閉じずに文を待つ。
    await terminal.show(planFeedback.replace(" ❯ 1.", "   1.").replace("   3.", " ❯ 3."));
    expect(onStillOpen).toHaveBeenCalledOnce();
    expect(result.current.choosing).toBe(false);
  });

  it("印が初めから付いている選択肢を選んだときは、描き直されただけでは終えず、確認が閉じるのを待つ", async () => {
    const terminal = screenStandIn(planFeedback);
    const { result, onStillOpen } = renderChoices(terminal);
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    act(() => result.current.choose(0));
    await terminal.show(`${planFeedback}\n`);
    expect(result.current.choosing).toBe(true);
    await terminal.show("● Plan approved");
    expect(result.current.choosing).toBe(false);
    expect(onStillOpen).not.toHaveBeenCalled();
  });

  it("番号を送っても確認が閉じなければ、ターミナルで続けてもらう", async () => {
    const terminal = screenStandIn(planFeedback);
    const { result, onStillOpen } = renderChoices(terminal);
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    act(() => result.current.choose(2));
    await terminal.show(planFeedback, { redrawn: false });
    expect(onStillOpen).toHaveBeenCalledOnce();
  });

  it("確認を出しているあいだに別の選択肢が描かれたら、読み直す", async () => {
    const terminal = screenStandIn(fetchPrompt);
    const { result } = renderChoices(terminal);
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    await terminal.show(planFeedback);
    await waitFor(() => expect(result.current.options?.[0]).toBe("Yes, and use auto mode"));
  });

  it("読んだあとで画面の確認が替わっていたら、押した番号を送らず、いまの選択肢を出す", async () => {
    const terminal = screenStandIn(fetchPrompt);
    const { result } = renderChoices(terminal);
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    terminal.paint(planFeedback);
    act(() => result.current.choose(1));
    expect(terminal.sent).toEqual([]);
    expect(result.current.options?.[1]).toBe("Yes, manually approve edits");
    expect(result.current.choosing).toBe(false);
  });

  it("番号を送ったあとに次の確認の報告が来たら、答えは届いたものとし、ターミナルに切り替えない", async () => {
    const terminal = screenStandIn(fetchPrompt);
    const { result, rerender, onStillOpen } = renderChoices(terminal);
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    act(() => result.current.choose(0));
    // 次の確認が、同じ描き直しで前の確認を置き換える。画面からは、前の確認が閉じたことが見えない。
    terminal.paint(planFeedback);
    rerender({ version: 2 });
    await terminal.show(planFeedback, { redrawn: false });
    expect(result.current.choosing).toBe(false);
    expect(result.current.options?.[0]).toBe("Yes, and use auto mode");
    expect(onStillOpen).not.toHaveBeenCalled();
  });

  it("描き直しを待てないターミナルでも止まらず、確認が閉じなければターミナルで続けてもらう", async () => {
    const sent: string[] = [];
    const screen = {
      redrawn: () => Promise.resolve(false),
      watchRedraws: () => () => undefined,
      shownText: () => fetchPrompt,
      columns: () => 80,
    };
    const { result, onStillOpen } = renderChoices({ screen, sendInput: (text: string) => { sent.push(text); } });
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    act(() => result.current.choose(1));
    await waitFor(() => expect(onStillOpen).toHaveBeenCalledOnce());
    expect(sent).toEqual(["2"]);
  });

  it("確認が閉じたら選択肢を持ち越さない", async () => {
    const { result, rerender } = renderChoices(screenStandIn(fetchPrompt));
    await waitFor(() => expect(result.current.options).toHaveLength(3));
    rerender({ version: null });
    expect(result.current.options).toBe("reading");
  });
});
