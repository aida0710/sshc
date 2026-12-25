import { act, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { StreamHandlers, TerminalStream } from "./stream";
import { resolveTerminalSettings } from "./resolvedTerminalSettings";
import { useTerminalSearch } from "./useTerminalSearch";

// outputWrittenMs は、届いた出力をターミナルが書き終えるのを待つ時間である。
const outputWrittenMs = 100;
// restoredGoneMs は、「接続しました」の知らせ（1.4秒）が消えるのを待つ上限である。
const restoredGoneMs = 4000;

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
const claudeCodeWorking: TerminalSession = {
  ...shell, programStatus: { app: "claude-code", state: "working", version: 1, changedAt: "2026-08-14T09:00:00Z" },
};
const claudeCodeAsking: TerminalSession = {
  ...shell,
  programStatus: { app: "claude-code", state: "blocked", kind: "permission", message: "approve Bash: date", version: 2, changedAt: "2026-08-14T09:00:00Z" },
};

const api = {
  streamPath: "/terminal/stream",
  terminalSessionDirectory: async () => null,
  terminalSessionConversation: async () => ({
    revision: "1", unchanged: false, earlier: false, queued: [], entries: [
      { id: "1", kind: "prompt" as const, text: "run date" },
      { id: "2", kind: "tool" as const, tool: { name: "Bash", summary: "date", detail: "", state: "pending" as const, result: "", failed: false } },
    ],
  }) as never,
  attachTerminalSessionConversationImage: async () => "",
  terminalSessionConversationImage: async () => new Blob(),
  terminalStreamTicket: async () => ({ streamTicket: "one-time" }),
};

// conversationSettings は、チャットだけを出すプリセットの設定である。
const conversationSettings = resolveTerminalSettings({ conversationView: "conversation" });

// permissionScreen は、Claude Code の許可の確認の画面である。second は2番目の選択肢の文。
function permissionScreen(second: string): string {
  return `\x1b[2J\x1b[H${"─".repeat(80)}\r\n Bash command\r\n date\r\n Do you want to proceed?\r\n ❯ 1. Yes\r\n   2. ${second}\r\n   3. No\r\n\r\n Esc to cancel`;
}

async function receive(streamIndex: number, output: string) {
  await act(async () => {
    streams[streamIndex]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false });
    streams[streamIndex]!.handlers.onOutput(new TextEncoder().encode(output));
    await new Promise((resolve) => setTimeout(resolve, outputWrittenMs));
  });
}

// reloadFromMenu は、チャットがターミナルを覆っていて、ヘッダーに再読み込みのボタンが無いときの操作である。
async function reloadFromMenu(expectedStreams: number) {
  expect(screen.queryByRole("button", { name: "Reload terminal" })).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Reload terminal" }));
  await waitFor(() => expect(streams).toHaveLength(expectedStreams));
}

async function reloadFromHeader(expectedStreams: number) {
  await userEvent.click(screen.getByRole("button", { name: "Reload terminal" }));
  await waitFor(() => expect(streams).toHaveLength(expectedStreams));
}

beforeEach(() => {
  streams.length = 0;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

describe("Claude Code の許可の確認の選択肢", () => {
  it("確認が出ているセッションを開くと、画面に描かれた選択肢がチャットに出る", async () => {
    render(<TerminalView session={claudeCodeAsking} api={api} settings={conversationSettings} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await receive(0, permissionScreen("Yes, and don't ask again for date"));

    expect(await screen.findByRole("button", { name: /don't ask again for date/ })).toBeInTheDocument();
  });

  it("ターミナルを再読み込みすると、新しいターミナルに描かれた選択肢に替わる", async () => {
    const { rerender } = render(<TerminalView session={claudeCodeWorking} api={api} settings={conversationSettings} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    rerender(<TerminalView session={claudeCodeAsking} api={api} settings={conversationSettings} />);
    await receive(0, permissionScreen("Yes, and don't ask again for date"));
    await reloadFromMenu(2);
    await receive(1, permissionScreen("Yes, and always allow access to /tmp"));

    expect(await screen.findByRole("button", { name: /always allow access to \/tmp/ })).toBeInTheDocument();
  });
});

describe("つながり直した知らせ", () => {
  it("出ているあいだにターミナルを再読み込みしても、少しして消える", async () => {
    const offlinePill = () => document.querySelector("[data-offline-pill]");
    render(<TerminalView session={shell} api={api} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await receive(0, "$ ");
    act(() => streams[0]!.handlers.onClose());
    await waitFor(() => expect(streams).toHaveLength(2), { timeout: restoredGoneMs });
    await waitFor(() => expect(offlinePill()).toHaveAttribute("data-offline-pill", "restored"));

    await reloadFromHeader(3);
    await waitFor(() => expect(offlinePill()).toBeNull(), { timeout: restoredGoneMs });
  });
});

describe("ターミナルの検索", () => {
  // openTerminal は、検索のアドオンを付けたターミナルを作り、search に結びつける。返す関数で、結びつけを外して片付ける。
  function openTerminal(search: ReturnType<typeof useTerminalSearch>) {
    const terminal = new Terminal({ allowProposedApi: true });
    const addon = new SearchAddon();
    terminal.loadAddon(addon);
    terminal.open(document.body.appendChild(document.createElement("div")));
    const unbind = search.bind(terminal, addon, document.body);
    return {
      write: (output: string) => new Promise<void>((resolve) => { terminal.write(output, resolve); }),
      close: () => {
        unbind();
        terminal.dispose();
      },
    };
  }

  it("検索したままターミナルを組み立て直すと、新しいターミナルの出力から探し直す", async () => {
    const { result } = renderHook(() => useTerminalSearch({ shortcutActive: false, region: { current: null }, bottomInset: { current: null }, returnFocus: vi.fn() }));
    const first = openTerminal(result.current);
    await act(() => first.write("error\r\n"));
    act(() => {
      result.current.show();
      result.current.setQuery("error");
    });
    await waitFor(() => expect(result.current.result.total).toBe(1));

    first.close();
    const second = openTerminal(result.current);
    await act(() => second.write("error\r\nerror\r\n"));

    await waitFor(() => expect(result.current.result.total).toBe(2));
    second.close();
  });
});
