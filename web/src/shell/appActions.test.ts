import { describe, expect, it, vi } from "vitest";
import { appActions, type AppActionContext } from "./appActions";

const context: AppActionContext = {
  terminalFace: true, sidebarSessions: [], currentSession: null, activeSessionId: null, panes: [], splitBesideActive: {},
  navigate: vi.fn(), showSession: vi.fn(), showSessionOnRunTarget: vi.fn(), openPalette: vi.fn(), requestSession: vi.fn(), toggleNavigation: vi.fn(),
  runTargets: [null], selectedRunTarget: null, chooseRunTarget: vi.fn(),
  sessionHistory: { canGoBack: false, canGoForward: false, go: vi.fn() }, showNextWaitingSession: vi.fn(),
};

describe("reopening the session closed last", () => {
  it("is offered, by its shortcut and in the command palette, only while a closed session can come back", () => {
    expect(appActions(context).undoCloseSession).toBeUndefined();

    const undoCloseSession = vi.fn();
    appActions({ ...context, undoCloseSession }).undoCloseSession?.();
    expect(undoCloseSession).toHaveBeenCalledOnce();
  });
});
