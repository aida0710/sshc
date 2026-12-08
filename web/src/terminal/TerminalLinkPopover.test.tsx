import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { TerminalLinkPopover } from "./TerminalLinkPopover";

const writeText = vi.hoisted(() => vi.fn());
vi.mock("../ui/clipboard", () => ({ clipboard: { readText: vi.fn(), writeText } }));

describe("TerminalLinkPopover", () => {
  it("offers only copying for a file path whose file this session cannot read", async () => {
    writeText.mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(
      <LanguageProvider>
        <TerminalLinkPopover
          selection={{
            link: { kind: "path", text: "/var/log/app.log", target: "/var/log/app.log", start: 0, end: 16 },
            x: 20,
            y: 30,
          }}
          onClose={onClose}
        />
      </LanguageProvider>,
    );

    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Copy link"]);
    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("/var/log/app.log");
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

  it("opens an HTTP link in a new isolated browser tab", async () => {
    const opened = { opener: window, close: vi.fn() };
    const open = vi.spyOn(window, "open").mockReturnValue(opened as unknown as Window);
    render(
      <LanguageProvider>
        <TerminalLinkPopover
          selection={{
            link: { kind: "url", text: "https://example.com/docs", target: "https://example.com/docs", start: 0, end: 24 },
            x: 20,
            y: 30,
          }}
          onClose={() => undefined}
        />
      </LanguageProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Open in browser" }));

    expect(open).toHaveBeenCalledWith("https://example.com/docs", "_blank", "noopener,noreferrer");
    expect(opened.opener).toBeNull();
    open.mockRestore();
  });

  it("copies the hidden destination rather than the visible OSC 8 label", async () => {
    writeText.mockResolvedValue(undefined);
    render(
      <LanguageProvider>
        <TerminalLinkPopover
          selection={{
            link: { kind: "url", text: "documentation", target: "https://example.com/actual", start: 0, end: 13 },
            x: 20,
            y: 30,
          }}
          onClose={() => undefined}
        />
      </LanguageProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "Copy link" }));
    expect(writeText).toHaveBeenCalledWith("https://example.com/actual");
  });

  it("URLの行き先は、ホストを別の行に出し、ホストもURL全体も切り詰めない", () => {
    const target = "https://mirage.test.sign-in.account-verification.session-0123456789@pelican.test/login";
    render(
      <LanguageProvider>
        <TerminalLinkPopover
          selection={{ link: { kind: "url", text: "sign in", target, start: 0, end: 7 }, x: 20, y: 30 }}
          onClose={() => undefined}
        />
      </LanguageProvider>,
    );

    // 画面の幅を測れない jsdom では、切り詰めないことを truncate の有無で確かめる。
    const host = screen.getByText("pelican.test");
    const address = screen.getByText(target);
    expect(host).not.toBe(address);
    expect(host).not.toHaveClass("truncate");
    expect(address).not.toHaveClass("truncate");
  });

  it("moves focus to the first action and returns it to the terminal when closed with Escape", async () => {
    const user = userEvent.setup();
    const terminalInput = document.createElement("textarea");
    document.body.append(terminalInput);
    terminalInput.focus();
    function Harness() {
      const [open, setOpen] = useState(true);
      return open ? (
        <TerminalLinkPopover
          selection={{
            link: { kind: "url", text: "https://example.com/docs", target: "https://example.com/docs", start: 0, end: 24 },
            x: 20,
            y: 30,
          }}
          onClose={() => setOpen(false)}
        />
      ) : null;
    }
    render(<LanguageProvider><Harness /></LanguageProvider>);

    expect(screen.getByRole("button", { name: "Open in browser" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Copy link" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Open in browser" })).toHaveFocus();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(terminalInput).toHaveFocus());
    terminalInput.remove();
  });
  it("別のマシンの localhost のリンクで「毎回聞く」なら、転送して開くか、そのまま開くかを選ばせる", async () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    render(
      <LanguageProvider>
        <TerminalLinkPopover
          selection={{ link: { kind: "url", text: "http://localhost:5173/", target: "http://localhost:5173/", start: 0, end: 22 }, x: 20, y: 30 }}
          opening="ask"
          onOpen={onOpen}
          onClose={onClose}
        />
      </LanguageProvider>,
    );

    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Forward and open", "Open as is", "Copy link"]);
    await userEvent.click(screen.getByRole("button", { name: "Open as is" }));
    expect(onOpen).toHaveBeenCalledWith("direct");
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("転送して開く設定なら、ブラウザで開く代わりに転送して開く", async () => {
    const onOpen = vi.fn();
    render(
      <LanguageProvider>
        <TerminalLinkPopover
          selection={{ link: { kind: "url", text: "http://localhost:5173/", target: "http://localhost:5173/", start: 0, end: 22 }, x: 20, y: 30 }}
          opening="forward"
          onOpen={onOpen}
          onClose={() => undefined}
        />
      </LanguageProvider>,
    );

    expect(screen.queryByRole("button", { name: "Open in browser" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Forward and open" }));
    expect(onOpen).toHaveBeenCalledWith("forwarded");
  });
});
