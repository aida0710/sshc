import { renderHook } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { defaultBindings } from "../keyconfig/bindings";
import { useAppShortcuts } from "./useAppShortcuts";

function ignoreNavigation() {}
function ignoreSession() {}
const noSessionHistory = { canGoBack: false, canGoForward: false, go: ignoreNavigation };

function ShortcutHarness({ ready, openPalette }: { ready: boolean; openPalette: () => void }) {
  useAppShortcuts({
    enabled: ready,
    shortcuts: defaultBindings,
    terminalFace: false,
    sidebarSessions: [],
    currentSession: null,
    activeSessionId: null,
    panes: [],
    splitBesideActive: {},
    navigate: ignoreNavigation,
    showSession: ignoreSession,
    showSessionOnRunTarget: ignoreSession,
    openPalette,
    requestSession: ignoreSession,
    toggleNavigation: ignoreNavigation,
    runTargets: [null],
    selectedRunTarget: null,
    chooseRunTarget: ignoreNavigation,
    sessionHistory: noSessionHistory,
    showNextWaitingSession: ignoreNavigation,
  });
  return <p>{ready ? "ready" : "starting"}</p>;
}

// IS_REACT_ACT_ENVIRONMENT は、React が act() の外の更新を警告するかを決める。この
// テストはブラウザと同じ順（画面の書き換え → ユーザーのキー入力 → 描画後の effect）を
// 作るので、act() で effect まで一度に流さず、その間だけ警告を止める。
type ReactActEnvironment = { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };

describe("useAppShortcuts", () => {
  // ready の画面が出た直後、描画後の effect が走る前に押された Ctrl+K も
  // パレットを開く。画面は操作できるように見えるので、そこで押したキーを
  // 捨てると、ユーザーには押しても何も起きなかったように見える。
  it("opens the palette for Ctrl+K pressed as soon as the ready screen is shown", async () => {
    const actEnvironment = globalThis as ReactActEnvironment;
    const previousActEnvironment = actEnvironment.IS_REACT_ACT_ENVIRONMENT;
    actEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
    const openPalette = vi.fn();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      root.render(<ShortcutHarness ready={false} openPalette={openPalette} />);
      await vi.waitFor(() => expect(container.textContent).toBe("starting"));

      // MutationObserver の知らせは、画面を書き換えた task のすぐあとの microtask で
      // 届く。描画後の effect はそのあとの task なので、ここで押したキーは、
      // effect がまだ走っていない時点のキー入力になる。
      const pressedOnTheReadyScreen = new Promise<void>((pressed) => {
        const observer = new MutationObserver(() => {
          if (container.textContent !== "ready") return;
          observer.disconnect();
          document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
          pressed();
        });
        observer.observe(container, { subtree: true, childList: true, characterData: true });
      });
      root.render(<ShortcutHarness ready openPalette={openPalette} />);
      await pressedOnTheReadyScreen;

      expect(openPalette).toHaveBeenCalledTimes(1);
    } finally {
      root.unmount();
      container.remove();
      actEnvironment.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
    }
  });
});

describe("useAppShortcuts on the terminal screen", () => {
  const bindings = { ...defaultBindings, newSession: ["Alt+N"], closeSession: ["Alt+W"], nextPane: ["Alt+]"], previousPane: ["Alt+["], splitRight: ["Alt+R"], splitBelow: ["Alt+D"], toggleNavigation: ["Alt+B"] };
  function press(key: string) {
    document.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true }));
  }
  function setUp(panes: string[], { splitSides = ["right", "bottom"] }: { splitSides?: readonly ("right" | "bottom")[] } = {}) {
    const showSession = vi.fn();
    const requestSession = vi.fn();
    const toggleNavigation = vi.fn();
    const splitBesideActive = Object.fromEntries(splitSides.map((side) => [side, vi.fn()]));
    renderHook(() => useAppShortcuts({
      enabled: true,
      shortcuts: bindings,
      terminalFace: true,
      sidebarSessions: [],
      currentSession: null,
      activeSessionId: "two",
      panes,
      splitBesideActive,
      navigate: ignoreNavigation,
      showSession,
      showSessionOnRunTarget: ignoreSession,
      openPalette: ignoreNavigation,
      requestSession,
      toggleNavigation,
      runTargets: [null],
      selectedRunTarget: null,
      chooseRunTarget: ignoreNavigation,
      sessionHistory: noSessionHistory,
      showNextWaitingSession: ignoreNavigation,
    }));
    return { showSession, requestSession, toggleNavigation, splitBesideActive };
  }

  it("asks the session list for a new session and to close the session shown", () => {
    const { requestSession } = setUp([]);
    press("n");
    press("w");
    expect(requestSession.mock.calls).toEqual([[{ action: "newSession" }], [{ action: "closeSession", sessionId: "two" }]]);
  });

  it("asks what goes beside the session shown, on the side of the shortcut", () => {
    const { splitBesideActive } = setUp([]);
    press("r");
    expect(splitBesideActive.right).toHaveBeenCalledOnce();
    expect(splitBesideActive.bottom).not.toHaveBeenCalled();
    press("d");
    expect(splitBesideActive.bottom).toHaveBeenCalledOnce();
  });

  it("leaves a split shortcut to the terminal while nothing can go on that side of the session", () => {
    // 右に足す幅は無いが、下には足せるとき。
    const { splitBesideActive } = setUp([], { splitSides: ["bottom"] });
    const pressed = new KeyboardEvent("keydown", { key: "r", altKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(pressed);
    expect(pressed.defaultPrevented).toBe(false);
    expect(splitBesideActive.bottom).not.toHaveBeenCalled();
  });

  it("moves between the panes of the split shown, going round at either end", () => {
    const { showSession } = setUp(["one", "two", "three"]);
    press("]");
    press("[");
    expect(showSession.mock.calls).toEqual([["three"], ["one"]]);
  });

  it("leaves the pane keys alone outside a split", () => {
    const { showSession } = setUp(["two"]);
    press("]");
    expect(showSession).not.toHaveBeenCalled();
  });

  it("shows or hides the navigation on its shortcut", () => {
    const { toggleNavigation } = setUp([]);
    press("b");
    expect(toggleNavigation).toHaveBeenCalledTimes(1);
  });
});

describe("useAppShortcuts for the remote session", () => {
  function setUp(runTargets: readonly (string | null)[], selectedRunTarget: string | null) {
    const chooseRunTarget = vi.fn();
    renderHook(() => useAppShortcuts({
      enabled: true,
      shortcuts: defaultBindings,
      terminalFace: true,
      sidebarSessions: [],
      currentSession: null,
      activeSessionId: null,
      panes: [],
      splitBesideActive: {},
      navigate: ignoreNavigation,
      showSession: ignoreSession,
      showSessionOnRunTarget: ignoreSession,
      openPalette: ignoreNavigation,
      requestSession: ignoreSession,
      toggleNavigation: ignoreNavigation,
      runTargets,
      selectedRunTarget,
      chooseRunTarget,
      sessionHistory: noSessionHistory,
      showNextWaitingSession: ignoreNavigation,
    }));
    return chooseRunTarget;
  }
  function press(init: KeyboardEventInit): KeyboardEvent {
    const pressed = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    document.dispatchEvent(pressed);
    return pressed;
  }

  // Slack のワークスペースと同じく、番号はリモートセッションの一覧の並び（1番目はこのマシン）。
  it("chooses the remote session of the number pressed, this machine being the first", () => {
    const chooseRunTarget = setUp([null, "bastion", "warehouse"], null);
    press({ key: "2", ctrlKey: true });
    press({ key: "3", metaKey: true });
    press({ key: "1", ctrlKey: true });
    expect(chooseRunTarget.mock.calls).toEqual([["bastion"], ["warehouse"], [null]]);
  });

  // Ctrl+3〜8 はターミナルでは制御文字（Ctrl+3 は ESC）。その番号のリモートセッションが無い間は取らない。
  it("leaves the key of a number with no remote session to the terminal", () => {
    const chooseRunTarget = setUp([null, "bastion"], null);
    const pressed = press({ key: "3", ctrlKey: true });
    expect(pressed.defaultPrevented).toBe(false);
    expect(chooseRunTarget).not.toHaveBeenCalled();
  });

  it("leaves every remote session key to the terminal while there is only this machine", () => {
    const chooseRunTarget = setUp([null], null);
    const pressed = [press({ key: "1", ctrlKey: true }), press({ key: "PageDown", altKey: true, shiftKey: true })];
    expect(pressed.map((event) => event.defaultPrevented)).toEqual([false, false]);
    expect(chooseRunTarget).not.toHaveBeenCalled();
  });

  it("goes to the next and the previous remote session, going round at either end", () => {
    const chooseRunTarget = setUp([null, "bastion", "warehouse"], "warehouse");
    press({ key: "PageDown", altKey: true, shiftKey: true });
    press({ key: "PageUp", altKey: true, shiftKey: true });
    expect(chooseRunTarget.mock.calls).toEqual([[null], ["bastion"]]);
  });
});

describe("前後のセッションのキー", () => {
  function setUp({ currentSessionId, terminalFace = true }: { currentSessionId: string; terminalFace?: boolean }) {
    const showSessionOnRunTarget = vi.fn();
    const row = (sessionId: string) => ({ runTarget: null, sessionId, listed: true });
    renderHook(() => useAppShortcuts({
      enabled: true,
      shortcuts: defaultBindings,
      terminalFace,
      sidebarSessions: [row("top"), row("middle"), row("bottom")],
      currentSession: { runTarget: null, sessionId: currentSessionId },
      activeSessionId: currentSessionId,
      panes: [],
      splitBesideActive: {},
      navigate: ignoreNavigation,
      showSession: ignoreSession,
      showSessionOnRunTarget,
      openPalette: ignoreNavigation,
      requestSession: ignoreSession,
      toggleNavigation: ignoreNavigation,
      runTargets: [null],
      selectedRunTarget: null,
      chooseRunTarget: ignoreNavigation,
      sessionHistory: noSessionHistory,
      showNextWaitingSession: ignoreNavigation,
    }));
    return showSessionOnRunTarget;
  }
  function press(key: "ArrowUp" | "ArrowDown"): KeyboardEvent {
    const pressed = new KeyboardEvent("keydown", { key, altKey: true, shiftKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(pressed);
    return pressed;
  }

  it("Alt+Shift+↓ で1つ下の行へ、Alt+Shift+↑ で1つ上の行へ移る", () => {
    const show = setUp({ currentSessionId: "middle" });
    press("ArrowDown");
    press("ArrowUp");
    expect(show.mock.calls).toEqual([[{ runTarget: null, sessionId: "bottom" }], [{ runTarget: null, sessionId: "top" }]]);
  });

  it.each([["bottom", "ArrowDown"], ["top", "ArrowUp"]] as const)("端の行（%s）で %s を押しても何も起こらず、ターミナルへも渡さない", (currentSessionId, key) => {
    const show = setUp({ currentSessionId });
    expect(press(key).defaultPrevented).toBe(true);
    expect(show).not.toHaveBeenCalled();
  });

  it("ターミナルの外では、端の行でも、見ていたセッションへ戻る", () => {
    const show = setUp({ currentSessionId: "bottom", terminalFace: false });
    press("ArrowDown");
    expect(show.mock.calls).toEqual([[{ runTarget: null, sessionId: "bottom" }]]);
  });
});

describe("useAppShortcuts for the session history", () => {
  function setUp(history: { canGoBack: boolean; canGoForward: boolean }) {
    const go = vi.fn();
    renderHook(() => useAppShortcuts({
      enabled: true,
      shortcuts: defaultBindings,
      terminalFace: true,
      sidebarSessions: [],
      currentSession: null,
      activeSessionId: null,
      panes: [],
      splitBesideActive: {},
      navigate: ignoreNavigation,
      showSession: ignoreSession,
      showSessionOnRunTarget: ignoreSession,
      openPalette: ignoreNavigation,
      requestSession: ignoreSession,
      toggleNavigation: ignoreNavigation,
      runTargets: [null],
      selectedRunTarget: null,
      chooseRunTarget: ignoreNavigation,
      sessionHistory: { ...history, go },
      showNextWaitingSession: ignoreNavigation,
    }));
    return go;
  }
  function press(init: KeyboardEventInit): KeyboardEvent {
    const pressed = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    document.dispatchEvent(pressed);
    return pressed;
  }

  it("Alt+[ と Alt+] で、前に見ていたセッションへ戻り、また進む", () => {
    const go = setUp({ canGoBack: true, canGoForward: true });
    press({ key: "[", altKey: true });
    press({ key: "]", altKey: true });
    press({ key: "ArrowLeft", ctrlKey: true, metaKey: true });
    expect(go.mock.calls).toEqual([["back"], ["forward"], ["back"]]);
  });

  // ターミナルへ渡すと、Alt+[ は ESC [ になり、シェルは次に打った字を制御の列の一部として読む。
  it("履歴の端で押した戻る・進むのキーは、何もせず、ターミナルへも渡さない", () => {
    const go = setUp({ canGoBack: false, canGoForward: false });
    const pressed = [press({ key: "[", altKey: true }), press({ key: "]", altKey: true })];
    expect(pressed.map((event) => event.defaultPrevented)).toEqual([true, true]);
    expect(go).not.toHaveBeenCalled();
  });
});
