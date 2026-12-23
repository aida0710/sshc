import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { defaultBindings } from "../keyconfig/bindings";
import type { Snippet } from "../snippets/api";
import { registerTerminalActions, type TerminalActions } from "../terminal/terminalActions";
import type { AppActionContext } from "./appActions";
import { usePaletteCommands } from "./usePaletteCommands";

vi.mock("./usePaletteSettingCommands", () => ({ usePaletteSettingCommands: () => [] }));

const uptime: Snippet = { id: "uptime", name: "Uptime", command: "uptime", description: "", variables: [], createdAt: "", updatedAt: "" };
const loginSteps: Snippet = { ...uptime, id: "login", command: "", steps: [{ wait: "", send: "cd /srv", enter: true }] };

// showSnippets は、terminalFace（ターミナルの画面を見ているか）と activeSessionId の状態で、パレットのスニペットを
// 選べる形にする。
function showSnippets({ terminalFace, activeSessionId }: { terminalFace: boolean; activeSessionId: string | null }) {
  const editSnippet = vi.fn();
  const openSnippetInQuickCommands = vi.fn();
  const unregister = registerTerminalActions("one", { openSnippetInQuickCommands } as unknown as TerminalActions);
  const context = { terminalFace, activeSessionId, runTargets: [], selectedRunTarget: null, panes: [], splitBesideActive: {}, sidebarSessions: [], sessionHistory: { canGoBack: false, canGoForward: false } } as unknown as AppActionContext;
  const { result } = renderHook(() => usePaletteCommands({
    passwordless: true, bindings: defaultBindings, actionContext: context, removeActiveFromSplit: null, osc52Enabled: false,
    onOSC52Change: vi.fn(), navigate: () => true, addConnection: vi.fn(), openSettingsItem: vi.fn(), openLocalShell: vi.fn(),
    editSnippet, onLocked: vi.fn(), onStillUnlocked: vi.fn(),
  }), { wrapper: ({ children }: { children: ReactNode }) => <LanguageProvider>{children}</LanguageProvider> });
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
