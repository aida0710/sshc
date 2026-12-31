import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { defaultBindings } from "../keyconfig/bindings";
import type { Snippet } from "../snippets/api";
import { registerShownNoticeCard } from "../terminal/shownNoticeCards";
import { registerTerminalActions, type TerminalActions } from "../terminal/terminalActions";
import type { AppActionContext } from "./appActions";
import { usePaletteCommands } from "./usePaletteCommands";

vi.mock("./usePaletteSettingCommands", () => ({ usePaletteSettingCommands: () => [] }));

const uptime: Snippet = { id: "uptime", name: "Uptime", command: "uptime", description: "", variables: [], createdAt: "", updatedAt: "" };
const loginSteps: Snippet = { ...uptime, id: "login", command: "", steps: [{ wait: "", send: "cd /srv", enter: true }] };

type Place = { terminalFace: boolean; activeSessionId: string | null };

// renderPaletteCommands は、terminalFace（ターミナルの画面を見ているか）と activeSessionId の状態で、パレットの操作を並べる。
function renderPaletteCommands({ terminalFace, activeSessionId }: Place, editSnippet: (id: string) => void = vi.fn()) {
  const context = { terminalFace, activeSessionId, runTargets: [], selectedRunTarget: null, panes: [], splitBesideActive: {}, sidebarSessions: [], sessionHistory: { canGoBack: false, canGoForward: false } } as unknown as AppActionContext;
  return renderHook(() => usePaletteCommands({
    passwordless: true, bindings: defaultBindings, actionContext: context, removeActiveFromSplit: null, osc52Enabled: false,
    onOSC52Change: vi.fn(), navigate: () => true, addConnection: vi.fn(), openSettingsItem: vi.fn(), openSettingsPage: vi.fn(), openLocalShell: vi.fn(),
    editSnippet, onLocked: vi.fn(), onStillUnlocked: vi.fn(),
  }), { wrapper: ({ children }: { children: ReactNode }) => <LanguageProvider>{children}</LanguageProvider> });
}

// showSnippets は、place の状態で、パレットのスニペットを選べる形にする。
function showSnippets(place: Place) {
  const editSnippet = vi.fn();
  const openSnippetInQuickCommands = vi.fn();
  const unregister = registerTerminalActions("one", { openSnippetInQuickCommands } as unknown as TerminalActions);
  const { result } = renderPaletteCommands(place, editSnippet);
  return { choose: (snippet: Snippet) => act(() => result.current.openSnippet(snippet)), editSnippet, openSnippetInQuickCommands, unregister };
}

describe("パレットで選んだスニペット", () => {
  let unregister = () => {};
  afterEach(() => unregister());

  it("ターミナルを表示していれば、そのターミナルのクイックコマンドで開く", () => {
    const shown = showSnippets({ terminalFace: true, activeSessionId: "one" });
    unregister = shown.unregister;
    shown.choose(uptime);
    expect(shown.openSnippetInQuickCommands).toHaveBeenCalledExactlyOnceWith("uptime");
    expect(shown.editSnippet).not.toHaveBeenCalled();
  });

  it("ほかの画面か、セッションの無いターミナルの画面では、編集する画面で開く", () => {
    for (const place of [{ terminalFace: false, activeSessionId: "one" }, { terminalFace: true, activeSessionId: null }]) {
      const shown = showSnippets(place);
      shown.choose(uptime);
      shown.unregister();
      expect(shown.editSnippet).toHaveBeenCalledExactlyOnceWith("uptime");
      expect(shown.openSnippetInQuickCommands).not.toHaveBeenCalled();
    }
  });

  it("接続のときに動く手順のスニペットは、ターミナルを表示していても、編集する画面で開く", () => {
    const shown = showSnippets({ terminalFace: true, activeSessionId: "one" });
    unregister = shown.unregister;
    shown.choose(loginSteps);
    expect(shown.editSnippet).toHaveBeenCalledExactlyOnceWith("login");
  });
});

describe("パレットの［お知らせに移動］", () => {
  const goToNotice = (commands: readonly { id: string; run: () => unknown }[]) => commands.find((command) => command.id === "focus-notice");

  it("見ているターミナルにカードが出ているあいだだけ先頭に並び、選ぶとカードへフォーカスを移す", () => {
    const { result } = renderPaletteCommands({ terminalFace: true, activeSessionId: "one" });
    expect(goToNotice(result.current.commands)).toBeUndefined();

    const focusCard = vi.fn();
    let hideCard = () => {};
    act(() => { hideCard = registerShownNoticeCard("one", focusCard); });
    expect(result.current.commands[0]?.id).toBe("focus-notice");
    act(() => { goToNotice(result.current.commands)?.run(); });
    expect(focusCard).toHaveBeenCalledOnce();

    act(() => hideCard());
    expect(goToNotice(result.current.commands)).toBeUndefined();
  });

  it("ほかのセッションのカードでは並ばない", () => {
    const { result } = renderPaletteCommands({ terminalFace: true, activeSessionId: "one" });
    let hideCard = () => {};
    act(() => { hideCard = registerShownNoticeCard("two", vi.fn()); });
    expect(goToNotice(result.current.commands)).toBeUndefined();
    act(() => hideCard());
  });
});
