import { act, render, waitFor } from "@testing-library/react";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { PresetTerminalSettings } from "../settings/terminalSettings";
import type { StreamHandlers, TerminalStream } from "./stream";
import { resolveTerminalSettings } from "./resolvedTerminalSettings";

// outputWrittenMs は、届いた出力をターミナルが書き終えるのを待つ時間である。
const outputWrittenMs = 50;

const streams: { handlers: StreamHandlers; stream: TerminalStream }[] = [];
vi.mock("./stream", () => ({
  openStream: (_ticket: string, _streamPath: string, handlers: StreamHandlers) => {
    const stream: TerminalStream = { send: vi.fn(), sendBinary: vi.fn(), resize: vi.fn(), acknowledge: vi.fn(), reportShown: vi.fn(), watchConversation: vi.fn(), close: vi.fn() };
    streams.push({ handlers, stream });
    return stream;
  },
}));

const { TerminalView } = await import("./TerminalView");

const shell: TerminalSession = {
  id: "a", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-08-14T09:00:00Z", state: "connected", problem: "",
};
const api = {
  streamPath: "/terminal/stream",
  terminalSessionDirectory: async () => null,
  terminalSessionConversation: async () => null,
  attachTerminalSessionConversationImage: async () => "",
  terminalSessionConversationImage: async () => new Blob(),
  terminalStreamTicket: async () => ({ streamTicket: "one-time" }),
};

function terminalWith(settings: PresetTerminalSettings) {
  return <TerminalView session={shell} api={api} settings={resolveTerminalSettings(settings)} />;
}

// openedTerminals は、組み立てたターミナルを、開いた順に持つ。
const openedTerminals: Terminal[] = [];
const openTerminal = Terminal.prototype.open;

beforeEach(() => {
  streams.length = 0;
  openedTerminals.length = 0;
  vi.spyOn(Terminal.prototype, "open").mockImplementation(function open(this: Terminal, parent: HTMLElement) {
    openedTerminals.push(this);
    openTerminal.call(this, parent);
  });
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

afterEach(() => { vi.restoreAllMocks(); });

async function rendered(settings: PresetTerminalSettings) {
  const { rerender } = render(terminalWith(settings));
  await waitFor(() => expect(streams).toHaveLength(1));
  return { choose: (chosen: PresetTerminalSettings) => rerender(terminalWith(chosen)) };
}

describe("開いているターミナルの設定を変える", () => {
  it("スクロールバック・フォントサイズ・操作・表示は、組み立て直さずに効く", async () => {
    const { choose } = await rendered({});
    expect(openedTerminals[0]!.options).toMatchObject({ scrollSensitivity: 1, scrollOnUserInput: true });

    choose({ browserScrollbackLines: 1234, fontSize: 19, scrollSensitivity: 3, scrollOnInput: false, scrollbar: false });

    expect(openedTerminals).toHaveLength(1);
    expect(openedTerminals[0]!.options).toMatchObject({
      scrollback: 1234, fontSize: 19, scrollSensitivity: 3, scrollOnUserInput: false, scrollbar: { showScrollbar: false },
    });
  });

  it("プログラムに伝えるターミナルの名前は、組み立て直さずに、次の問い合わせから替わる", async () => {
    const { choose } = await rendered({});
    choose({ terminalIdentity: "kitty" });
    await act(async () => {
      streams[0]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false });
      streams[0]!.handlers.onOutput(new TextEncoder().encode("\x1b[>q"));
      await new Promise((resolve) => setTimeout(resolve, outputWrittenMs));
    });

    expect(openedTerminals).toHaveLength(1);
    expect(streams[0]!.stream.send).toHaveBeenCalledWith(expect.stringContaining("kitty"));
  });

  it("WebGLの設定を変えると、ターミナルを組み立て直す", async () => {
    const { choose } = await rendered({});
    choose({ webgl: false });
    await waitFor(() => expect(openedTerminals).toHaveLength(2));
  });

  it("中身の同じ設定を渡し直しても、組み立て直さない", async () => {
    const { choose } = await rendered({ webgl: false, scrollSensitivity: 2 });
    choose({ webgl: false, scrollSensitivity: 2 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, outputWrittenMs)); });
    expect(openedTerminals).toHaveLength(1);
    expect(streams).toHaveLength(1);
  });
});
