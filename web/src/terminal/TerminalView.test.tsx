import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamHandlers, TerminalStream } from "./stream";
import { ApiError } from "../api/client";
import type { TerminalSession } from "../api/terminalSessions";
import { clipboard } from "../ui/clipboard";
import { reducedMotionQuery } from "../ui/reducedMotion";
import { mobileViewportQuery } from "../ui/useMediaQuery";

// outputWrittenMs は、届いた出力をターミナルが書き終えるのを待つ時間である。
const outputWrittenMs = 50;
// flickMoveAfterMs は、指を置いてから動かすまでの時間である。払う速さは動いた距離をこの時間で割って出し
// （touchScroll.ts）、100ms より間があくと払いとみなさないので、その手前に収める。
const flickMoveAfterMs = 20;

const streams: { handlers: StreamHandlers; stream: TerminalStream }[] = [];
vi.mock("./stream", () => ({
  openStream: (_ticket: string, _streamPath: string, handlers: StreamHandlers) => {
    const stream: TerminalStream = { send: vi.fn(), sendBinary: vi.fn(), resize: vi.fn(), acknowledge: vi.fn(), reportShown: vi.fn(), watchConversation: vi.fn(), close: vi.fn() };
    streams.push({ handlers, stream });
    return stream;
  },
}));
// savedNames are the names of the files the terminal saved.
const savedNames: string[] = [];
vi.mock("../ui/saveFile", () => ({
  saveFile: async (_blob: Blob, name: string) => {
    savedNames.push(name);
    return { release: () => {} };
  },
}));
vi.mock("./TerminalQuickCommands", () => ({
  TerminalQuickCommands: ({ onOpenSnippet }: { onOpenSnippet?: (id: string) => void }) => (
    <div role="dialog" aria-label="Quick Commands panel">
      Server-backed commands
      {onOpenSnippet === undefined ? null : <button type="button" onClick={() => onOpenSnippet("status")}>Edit in Snippets</button>}
    </div>
  ),
}));

// keyBarLayout is the key bar in force; a test may choose one without some keys.
const { defaultKeyBarLayout } = await import("../keybar/keyBarLayout");
let keyBarLayout = defaultKeyBarLayout;
vi.mock("../keybar/keyBarPresets", async (original) => ({
  ...(await original<typeof import("../keybar/keyBarPresets")>()),
  useKeyBarLayout: () => keyBarLayout,
}));

const { TerminalView } = await import("./TerminalView");
const { LanguageProvider, useLanguage } = await import("../i18n/context");
const { setDirectInput } = await import("./useDirectInput");
const { fakeSettingsServer } = await import("../testing/settingsServer");

const session: TerminalSession = {
  id: "a", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-08-14T09:00:00Z", state: "connected", problem: "",
};

// ChooseJapanese は、画面の言語を日本語に変えるボタンである。
function ChooseJapanese() {
  const { setLocale } = useLanguage();
  return <button type="button" onClick={() => setLocale("ja")}>Japanese</button>;
}

function renderView(terminalStreamTicket = vi.fn(async () => ({ streamTicket: "one-time" }))) {
  render(<TerminalView session={session} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket }} />);
  return terminalStreamTicket;
}

beforeEach(() => {
  streams.length = 0;
  savedNames.length = 0;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

afterEach(() => {
  vi.useRealTimers();
});

describe("TerminalView", () => {
  it("says which VPN route an SSH connection takes, and says nothing when it takes none", () => {
    const ssh: TerminalSession = { ...session, kind: "ssh", alias: "tains", title: "tains" };
    const { rerender } = render(
      <TerminalView session={ssh} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} vpnProfile="tundra" />,
    );

    expect(screen.getByTitle("This connection goes through the VPN route tundra.")).toBeVisible();

    rerender(<TerminalView session={ssh} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);
    expect(screen.queryByTitle(/goes through the VPN route/)).toBeNull();
  });

  it("retains normal cursor blinking when reduced motion is disabled", () => {
    let cursorBlink: boolean | undefined;
    const originalOpen = Terminal.prototype.open;
    const open = vi.spyOn(Terminal.prototype, "open").mockImplementation(function (this: Terminal, parent: HTMLElement) {
      cursorBlink = this.options.cursorBlink;
      return originalOpen.call(this, parent);
    });

    try {
      renderView();
      expect(cursorBlink).toBe(true);
    } finally {
      open.mockRestore();
    }
  });

  it("keeps the cursor static when the operating system requests reduced motion", () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === reducedMotionQuery,
      media: query,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    let cursorBlink: boolean | undefined;
    const originalOpen = Terminal.prototype.open;
    const open = vi.spyOn(Terminal.prototype, "open").mockImplementation(function (this: Terminal, parent: HTMLElement) {
      cursorBlink = this.options.cursorBlink;
      return originalOpen.call(this, parent);
    });

    try {
      renderView();
      expect(cursorBlink).toBe(false);
    } finally {
      open.mockRestore();
    }
  });

  it("draws at the same font size on a phone viewport as on a PC when the settings leave the size unset", () => {
    let phone = true;
    const listeners: (() => void)[] = [];
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      get matches() { return query === mobileViewportQuery && phone; },
      media: query,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: (_type: string, listener: () => void) => { listeners.push(listener); },
      removeEventListener: () => {},
    }));
    let view: Terminal | undefined;
    const originalOpen = Terminal.prototype.open;
    const open = vi.spyOn(Terminal.prototype, "open").mockImplementation(function (this: Terminal, parent: HTMLElement) {
      view = this;
      return originalOpen.call(this, parent);
    });

    try {
      renderView();
      expect(view?.options.fontSize).toBe(13);

      phone = false;
      act(() => listeners.forEach((listener) => listener()));
      expect(view?.options.fontSize).toBe(13);
    } finally {
      open.mockRestore();
    }
  });

  for (const [name, visibleText, opensAtOnce] of [
    ["shows the real address first when an OSC 8 link's text names another address", "https://github.com/", false],
    ["opens an OSC 8 link at once when its text names its own address", "https://evil.example/", true],
  ] as const) {
    it(name, async () => {
      let view: Terminal | undefined;
      const originalOpen = Terminal.prototype.open;
      const open = vi.spyOn(Terminal.prototype, "open").mockImplementation(function (this: Terminal, parent: HTMLElement) {
        view = this;
        return originalOpen.call(this, parent);
      });
      const openWindow = vi.spyOn(window, "open").mockReturnValue(null);

      try {
        renderView();
        const terminal = view!;
        // What `\e]8;;https://evil.example/\e\\<text>\e]8;;\e\\` leaves on screen.
        await new Promise<void>((resolve) => terminal.write(visibleText, resolve));
        const range = { start: { x: 1, y: 1 }, end: { x: visibleText.length, y: 1 } };
        const ctrlClick = new MouseEvent("click", { ctrlKey: true, clientX: 10, clientY: 10 });
        act(() => terminal.options.linkHandler?.activate(ctrlClick, "https://evil.example/", range));

        if (opensAtOnce) {
          expect(openWindow).toHaveBeenCalledWith("https://evil.example/", "_blank", "noopener,noreferrer");
          expect(screen.queryByRole("dialog", { name: "Terminal link actions" })).toBeNull();
        } else {
          expect(openWindow).not.toHaveBeenCalled();
          const popover = screen.getByRole("dialog", { name: "Terminal link actions" });
          expect(popover).toHaveTextContent("https://evil.example/");
        }
      } finally {
        openWindow.mockRestore();
        open.mockRestore();
      }
    });
  }

  it("keeps its title and search toolbar visible", () => {
    render(<TerminalView session={session} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);

    expect(screen.getByRole("region", { name: "Terminal for zsh" })).toBeVisible();
    expect(screen.getByText("zsh", { exact: true })).toBeVisible();
    expect(screen.getByRole("button", { name: "Find" })).toBeVisible();
    expect(screen.getByText("connected", { exact: true })).toBeVisible();
  });

  // touchScreen makes this browser a touch screen; phone also gives it a phone's width.
  function touchScreen({ phone }: { phone: boolean }) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query === mobileViewportQuery ? phone : query.includes("pointer: coarse"), media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      addListener: vi.fn(), removeListener: vi.fn(),
    }));
  }

  function tap(target: Element) {
    fireEvent.touchStart(target, { touches: [{ clientX: 20, clientY: 20 }] });
    fireEvent.touchEnd(target);
  }

  it("waits for a deliberate tap before focusing input on a touch device", async () => {
    touchScreen({ phone: false });
    const focus = vi.spyOn(Terminal.prototype, "focus");
    try {
      const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
      const { rerender } = render(<TerminalView session={session} api={api} active focusRequest={1} />);
      await waitFor(() => expect(streams).toHaveLength(1));
      expect(focus).not.toHaveBeenCalled();
      // The session is shown again, as when the one shown before it is closed.
      rerender(<TerminalView session={session} api={api} active focusRequest={2} />);
      expect(focus).not.toHaveBeenCalled();
      const overlay = document.querySelector(".sshc-select-overlay")!;
      // 指を払って離すと、行は惰性で動き続ける。払う速さが決まるよう、指を動かす前に少し待つ。
      fireEvent.touchStart(overlay, { touches: [{ clientX: 20, clientY: 20 }] });
      await new Promise((resolve) => setTimeout(resolve, flickMoveAfterMs));
      fireEvent.touchMove(overlay, { touches: [{ clientX: 20, clientY: 60 }] });
      fireEvent.touchEnd(overlay);
      expect(focus).not.toHaveBeenCalled();
      // 惰性で動く行を止める指はタップではない。止まった行を押す次の指がタップになる。
      tap(overlay);
      expect(focus).not.toHaveBeenCalled();
      tap(overlay);
      expect(focus).toHaveBeenCalledOnce();
    } finally {
      focus.mockRestore();
    }
  });

  it("types into the phone's text box on a tap, and into the terminal after the key bar's Ctrl", async () => {
    touchScreen({ phone: true });
    const focus = vi.spyOn(Terminal.prototype, "focus");
    document.documentElement.dataset.keyboardOpen = "true";
    try {
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      const field = screen.getByRole("textbox", { name: "Text to send to the terminal" });
      await waitFor(() => expect(field).toBeEnabled());

      tap(document.querySelector(".sshc-select-overlay")!);
      expect(field).toHaveFocus();
      expect(focus).not.toHaveBeenCalled();

      // The next key typed takes Ctrl, and the terminal is what reads it.
      const ctrl = screen.getByRole("button", { name: "Ctrl" });
      fireEvent.pointerDown(ctrl);
      fireEvent.click(ctrl);
      expect(focus).toHaveBeenCalledOnce();
    } finally {
      delete document.documentElement.dataset.keyboardOpen;
      focus.mockRestore();
    }
  });

  it("leaves a closed keyboard closed on a tap when the preset opens it only from the key bar, whose button opens it", async () => {
    touchScreen({ phone: true });
    fakeSettingsServer({ presets: [{ id: "default", interface: { openKeyboardManually: true } }] });
    document.documentElement.dataset.keyboardOpen = "false";
    try {
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      const field = screen.getByRole("textbox", { name: "Text to send to the terminal" });
      await waitFor(() => expect(field).toBeEnabled());
      const show = await screen.findByRole("button", { name: "Show keyboard" });

      tap(document.querySelector(".sshc-select-overlay")!);
      expect(field).not.toHaveFocus();

      fireEvent.pointerDown(show);
      fireEvent.click(show);
      expect(field).toHaveFocus();
    } finally {
      delete document.documentElement.dataset.keyboardOpen;
    }
  });

  it("still types on a tap on a touch screen the size of a computer, which has no key bar to open the keyboard from", async () => {
    touchScreen({ phone: false });
    fakeSettingsServer({ presets: [{ id: "default", interface: { openKeyboardManually: true } }] });
    const focus = vi.spyOn(Terminal.prototype, "focus");
    try {
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      await waitFor(() => expect(document.querySelector(".sshc-select-overlay")).not.toBeNull());
      tap(document.querySelector(".sshc-select-overlay")!);
      expect(focus).toHaveBeenCalledOnce();
      expect(screen.queryByRole("button", { name: "Show keyboard" })).not.toBeInTheDocument();
    } finally {
      focus.mockRestore();
    }
  });

  it("types straight into the terminal after the key bar's direct input key, with the text box hidden, and back", async () => {
    touchScreen({ phone: true });
    const focus = vi.spyOn(Terminal.prototype, "focus");
    document.documentElement.dataset.keyboardOpen = "true";
    try {
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      const field = screen.getByRole("textbox", { name: "Text to send to the terminal" });
      await waitFor(() => expect(field).toBeEnabled());
      tap(document.querySelector(".sshc-select-overlay")!);
      expect(field).toHaveFocus();

      // The keyboard stays up: the focus goes from the text box to the terminal, and the box goes away.
      const toggle = screen.getByRole("button", { name: "Type into the terminal" });
      fireEvent.pointerDown(toggle);
      fireEvent.click(toggle);
      expect(focus).toHaveBeenCalledOnce();
      expect(toggle).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByRole("textbox", { name: "Text to send to the terminal" })).not.toBeInTheDocument();
      tap(document.querySelector(".sshc-select-overlay")!);
      expect(focus).toHaveBeenCalledTimes(2);

      // Back to the text box, which takes the focus from the terminal.
      document.querySelector<HTMLTextAreaElement>(".xterm-helper-textarea")?.focus();
      fireEvent.click(toggle);
      expect(screen.getByRole("textbox", { name: "Text to send to the terminal" })).toHaveFocus();
      expect(toggle).toHaveAttribute("aria-pressed", "false");
    } finally {
      setDirectInput(false);
      delete document.documentElement.dataset.keyboardOpen;
      focus.mockRestore();
    }
  });

  it("keeps the text box where the key bar in force has no key to switch back to it", async () => {
    touchScreen({ phone: true });
    setDirectInput(true);
    keyBarLayout = { keys: [{ key: "Escape" }], moreKeys: [] };
    try {
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      expect(screen.getByRole("textbox", { name: "Text to send to the terminal" })).toBeVisible();
      expect(screen.queryByRole("button", { name: "Type into the terminal" })).not.toBeInTheDocument();
    } finally {
      setDirectInput(false);
      keyBarLayout = defaultKeyBarLayout;
    }
  });

  it("owns search from outside the terminal and repeated searches only while active", async () => {
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    const view = render(<TerminalView session={session} api={api} searchShortcutActive />);
    expect(fireEvent.keyDown(document.body, { key: "f", ctrlKey: true, cancelable: true })).toBe(false);
    const input = await screen.findByRole("textbox", { name: "Search terminal output" });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "keep query" } });
    expect(fireEvent.keyDown(input, { key: "f", ctrlKey: true, cancelable: true })).toBe(false);
    expect(input).toHaveValue("keep query");
    view.rerender(<TerminalView session={session} api={api} searchShortcutActive={false} />);
    expect(fireEvent.keyDown(input, { key: "f", ctrlKey: true, cancelable: true })).toBe(true);
  });

  it("opens search as an overlay with match-case, regex and invalid-pattern feedback", async () => {
    renderView();
    await userEvent.click(screen.getByRole("button", { name: "Find" }));

    const input = screen.getByRole("textbox", { name: "Search terminal output" });
    expect(input.parentElement).toHaveClass("absolute");
    const matchCase = screen.getByRole("button", { name: "Match case" });
    const regex = screen.getByRole("button", { name: "Use regular expression" });
    expect(matchCase).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(matchCase);
    await userEvent.click(regex);
    expect(matchCase).toHaveAttribute("aria-pressed", "true");
    expect(regex).toHaveAttribute("aria-pressed", "true");
    fireEvent.change(input, { target: { value: "[" } });
    expect(await screen.findByText("Invalid")).toBeVisible();
  });

  it("accepts OSC 52 only after it is turned on for every terminal", async () => {
    renderView();
    await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
    const toggle = screen.getByRole("menuitemcheckbox", { name: /OSC 52/ });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await userEvent.click(toggle);
    expect(screen.getByText("OSC 52 clipboard writes are now allowed in every terminal.")).toBeVisible();
  });

  it("reports an OSC 52 change so the setting for every terminal is saved", async () => {
    const onOsc52Change = vi.fn();
    render(<TerminalView session={session} osc52Enabled onOsc52Change={onOsc52Change} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);
    await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
    const toggle = screen.getByRole("menuitemcheckbox", { name: /OSC 52/ });
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await userEvent.click(toggle);
    expect(onOsc52Change).toHaveBeenCalledWith(false);
  });

  it("keeps the OSC 52 toggle unchanged and reports persistence failure", async () => {
    const onOsc52Change = vi.fn(async () => Promise.reject(new Error("save failed")));
    render(<TerminalView session={session} osc52Enabled onOsc52Change={onOsc52Change} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);
    await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
    await userEvent.click(screen.getByRole("menuitemcheckbox", { name: /OSC 52/ }));
    await waitFor(() => expect(onOsc52Change).toHaveBeenCalledWith(false));
    expect(await screen.findByText("The terminal settings could not be saved.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
    expect(screen.getByRole("menuitemcheckbox", { name: /OSC 52/ })).toHaveAttribute("aria-checked", "true");
  });

  it("opens server-backed Quick Commands without wiring the browser stream writer", async () => {
    renderView();
    await waitFor(() => expect(streams).toHaveLength(1));

    await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Quick Commands" }));
    expect(screen.getByRole("dialog", { name: "Quick Commands panel" })).toBeVisible();
    expect(streams[0]?.stream.send).not.toHaveBeenCalled();
  });

  it("gives Quick Commands the way to open a snippet in Snippets", async () => {
    const onOpenSnippet = vi.fn();
    render(<TerminalView session={session} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} onOpenSnippet={onOpenSnippet} />);
    await waitFor(() => expect(streams).toHaveLength(1));

    await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Quick Commands" }));
    await userEvent.click(screen.getByRole("button", { name: "Edit in Snippets" }));

    expect(onOpenSnippet).toHaveBeenCalledExactlyOnceWith("status");
  });

  it("keeps only search, reload and overflow in the terminal header", () => {
    renderView();
    expect(screen.getByRole("button", { name: "Find" })).toBeVisible();
    expect(screen.getByRole("button", { name: "More terminal actions" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Quick Commands" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy recent terminal context" })).toBeNull();
    expect(within(screen.getByRole("button", { name: "Find" }).parentElement!).getAllByRole("button")).toHaveLength(3);
  });

  it("lets the terminal be dragged by the name in its header, whether or not it is a pane of a split", () => {
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    const headerDrag = { onDragStart: vi.fn(), onDragEnd: vi.fn() };
    const view = render(<TerminalView session={session} api={api} headerDrag={headerDrag} />);
    const name = () => within(screen.getByRole("button", { name: "Find" }).parentElement!).getByText("zsh", { exact: true });
    const handle = name().closest("[draggable]");
    expect(handle).toHaveAttribute("draggable", "true");
    fireEvent.dragStart(handle!);
    fireEvent.dragEnd(handle!);
    expect(headerDrag.onDragStart).toHaveBeenCalledOnce();
    expect(headerDrag.onDragEnd).toHaveBeenCalledOnce();

    view.rerender(<TerminalView session={session} api={api} />);
    expect(name().closest("[draggable]")).toBeNull();
  });

  it("adds a split pane's remove button to the header, and the way out of focus while focused, without reopening the terminal", async () => {
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    const splitPane = { moving: null, focusMode: false, onMove: vi.fn(), onFocusMode: vi.fn(), onRemove: vi.fn() };
    const view = render(<TerminalView session={session} api={api} splitPane={splitPane} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    const header = screen.getByRole("button", { name: "Find" }).parentElement!;
    const headerButtons = () => within(header).getAllByRole("button").map((button) => button.getAttribute("aria-label"));
    expect(within(header).getByText("zsh", { exact: true })).toBeVisible();
    expect(headerButtons()).toEqual(["Find", "Reload terminal", "More terminal actions", "Remove zsh from split view"]);
    await userEvent.click(within(header).getByRole("button", { name: "Remove zsh from split view" }));
    expect(splitPane.onRemove).toHaveBeenCalledOnce();

    view.rerender(<TerminalView session={session} api={api} splitPane={{ ...splitPane, focusMode: true }} />);
    expect(headerButtons()).toEqual(["Find", "Reload terminal", "More terminal actions", "Exit focus", "Remove zsh from split view"]);
    await userEvent.click(within(header).getByRole("button", { name: "Exit focus" }));
    expect(splitPane.onFocusMode).toHaveBeenCalledOnce();

    view.rerender(<TerminalView session={session} api={api} />);
    expect(headerButtons()).toEqual(["Find", "Reload terminal", "More terminal actions"]);
    expect(streams).toHaveLength(1);
    expect(streams[0]!.stream.close).not.toHaveBeenCalled();
  });

  it("reviews a multiline paste before sending it and can remove only the final Enter", async () => {
    renderView();
    await waitFor(() => expect(streams).toHaveLength(1));
    const host = document.querySelector<HTMLElement>("[data-terminal-host]")!;

    fireEvent.paste(host, {
      clipboardData: { getData: () => "printf one\nprintf two\n" },
    });

    expect(await screen.findByRole("dialog", { name: "Review paste to localhost" })).toBeVisible();
    expect(streams[0]!.stream.send).not.toHaveBeenCalled();
    await userEvent.click(screen.getByText("Paste preview with control characters made visible"));
    expect(screen.getByLabelText("Paste preview with control characters made visible")).toHaveTextContent(
      "printf one\\n printf two\\n",
      { normalizeWhitespace: true },
    );

    await userEvent.click(screen.getByRole("button", { name: "Paste without final Enter" }));

    expect(streams[0]!.stream.send).toHaveBeenCalledOnce();
    expect(streams[0]!.stream.send).toHaveBeenCalledWith("printf one\rprintf two");
    expect(screen.queryByRole("dialog", { name: "Review paste to localhost" })).toBeNull();
  });

  describe("the phone's text box", () => {
    beforeEach(() => {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query === mobileViewportQuery,
        media: query,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
    });

    it("opens the navigation from a menu button at the top, not one that looks like Back", async () => {
      const openNavigation = vi.fn();
      render(<TerminalView session={session} onOpenNavigation={openNavigation} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);

      const toggle = screen.getByRole("button", { name: "Navigation" });
      expect(toggle.querySelector("[data-icon]")).toHaveAttribute("data-icon", "menu");
      await userEvent.click(toggle);
      expect(openNavigation).toHaveBeenCalledOnce();
    });

    it("shows a phone's lost connection in the pill over the dimmed terminal, with nothing to open first", () => {
      render(<TerminalView session={{
        ...session, kind: "ssh", alias: "bastion", title: "bastion", state: "exited",
        exited: { code: -1, signal: "", at: "2026-08-26T01:00:00Z", connectionLost: true },
      }} onReconnect={vi.fn().mockResolvedValue(true)} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);

      expect(screen.queryByRole("button", { name: "Notices" })).toBeNull();
      expect(document.querySelector("[data-offline-pill]")).toHaveTextContent("Disconnected");
      expect(document.querySelector("[data-terminal-host]")).toHaveAttribute("data-offline");
      expect(screen.getByRole("button", { name: "Reconnect" })).toBeVisible();
    });

    it("shows no notices button while a phone's session has nothing to say", async () => {
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      act(() => streams[0]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false }));
      expect(screen.queryByRole("button", { name: "Notices" })).toBeNull();
    });

    async function openComposer() {
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      const field = screen.getByRole("textbox", { name: "Text to send to the terminal" });
      await waitFor(() => expect(screen.getByRole("button", { name: "Press Enter" })).toHaveAttribute("aria-disabled", "false"));
      return field;
    }

    it("sends the typed text as a paste and then presses Enter, and empties itself", async () => {
      const field = await openComposer();

      await userEvent.type(field, "printf ok");
      await userEvent.click(screen.getByRole("button", { name: "Send" }));

      expect(streams[0]!.stream.send).toHaveBeenNthCalledWith(1, "printf ok");
      expect(streams[0]!.stream.send).toHaveBeenNthCalledWith(2, "\r");
      expect(field).toHaveValue("");
    });

    it("presses Enter when sent empty", async () => {
      await openComposer();

      await userEvent.click(screen.getByRole("button", { name: "Press Enter" }));

      expect(streams[0]!.stream.send).toHaveBeenCalledOnce();
      expect(streams[0]!.stream.send).toHaveBeenCalledWith("\r");
    });

    it("reviews text with a line break like a paste, and sends it with Enter only when accepted", async () => {
      const field = await openComposer();
      fireEvent.change(field, { target: { value: "printf one\nprintf two" } });

      await userEvent.click(screen.getByRole("button", { name: "Send" }));
      expect(await screen.findByRole("dialog", { name: "Review paste to localhost" })).toBeVisible();
      expect(streams[0]!.stream.send).not.toHaveBeenCalled();

      await userEvent.click(screen.getByRole("button", { name: "Paste" }));

      expect(streams[0]!.stream.send).toHaveBeenNthCalledWith(1, "printf one\rprintf two");
      expect(streams[0]!.stream.send).toHaveBeenNthCalledWith(2, "\r");
      expect(field).toHaveValue("");
    });

    it.each([
      ["a session that is still connecting", { state: "connecting" }, "Not connected yet."],
      ["a session that is reconnecting", { state: "reconnecting" }, "Not connected yet."],
      ["an SSH session that failed or was lost", { kind: "ssh", alias: "bastion", state: "exited", exited: { code: -1, signal: "", at: "2026-08-26T01:00:00Z", connectionLost: true } }, "Reconnect, then send it again"],
      ["a local shell that ended", { state: "exited", exited: { code: 0, signal: "", at: "2026-08-26T01:00:00Z" } }, "Open a new session"],
    ] as const)("keeps the text and says what to do for %s", async (_name, state, advice) => {
      render(<TerminalView session={{ ...session, ...state }} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);
      await waitFor(() => expect(streams).toHaveLength(1));
      const field = screen.getByRole("textbox", { name: "Text to send to the terminal" });
      fireEvent.change(field, { target: { value: "長い依頼" } });

      const send = screen.getByRole("button", { name: "Send" });
      expect(send).toHaveAttribute("aria-disabled", "true");
      await userEvent.click(send);

      expect(streams[0]!.stream.send).not.toHaveBeenCalled();
      expect(field).toHaveValue("長い依頼");
      expect(field).toBeEnabled();
      expect(await screen.findByText(new RegExp(advice))).toBeVisible();
    });

    it("sends the answer to an authentication prompt while the session is connecting", async () => {
      render(<TerminalView session={{ ...session, state: "connecting", awaitingPrompt: true }} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);
      await waitFor(() => expect(streams).toHaveLength(1));
      act(() => streams[0]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false }));
      const field = screen.getByRole("textbox", { name: "Text to send to the terminal" });
      fireEvent.change(field, { target: { value: "secret" } });
      await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveAttribute("aria-disabled", "false"));

      await userEvent.click(screen.getByRole("button", { name: "Send" }));

      expect(streams[0]!.stream.send).toHaveBeenNthCalledWith(1, "secret");
      expect(streams[0]!.stream.send).toHaveBeenNthCalledWith(2, "\r");
      expect(field).toHaveValue("");
    });

    it("keeps the text when the review is cancelled", async () => {
      const field = await openComposer();
      fireEvent.change(field, { target: { value: "printf one\nprintf two" } });

      await userEvent.click(screen.getByRole("button", { name: "Send" }));
      await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

      expect(streams[0]!.stream.send).not.toHaveBeenCalled();
      expect(field).toHaveValue("printf one\nprintf two");
    });
  });

  it("names the paste destination as the header does, the alias and not the title the terminal set", async () => {
    render(<TerminalView session={{
      ...session, kind: "ssh", alias: "orchid", title: "vim notes.md",
      presentation: { displayTitle: "vim notes.md", titleSource: "terminal", titlePinned: false },
    }} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    const host = document.querySelector<HTMLElement>("[data-terminal-host]")!;

    fireEvent.paste(host, { clipboardData: { getData: () => "echo one\necho two" } });

    expect(await screen.findByRole("dialog", { name: "Review paste to orchid" })).toBeVisible();
  });

  it("cancels a risky paste without sending any bytes", async () => {
    renderView();
    await waitFor(() => expect(streams).toHaveLength(1));
    const host = document.querySelector<HTMLElement>("[data-terminal-host]")!;
    fireEvent.paste(host, { clipboardData: { getData: () => "echo safe\necho dangerous" } });

    await userEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(streams[0]!.stream.send).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Review paste to localhost" })).toBeNull();
  });

  it("never carries a pending paste into a different terminal session", async () => {
    const ticket = vi.fn(async () => ({ streamTicket: "one-time" }));
    const rendered = render(<TerminalView session={session} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: ticket }} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    const host = document.querySelector<HTMLElement>("[data-terminal-host]")!;
    fireEvent.paste(host, { clipboardData: { getData: () => "echo one\necho two" } });
    expect(await screen.findByRole("dialog", { name: "Review paste to localhost" })).toBeVisible();

    rendered.rerender(
      <TerminalView
        session={{ ...session, id: "b", title: "bash" }}
        api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: ticket }}
      />,
    );

    expect(screen.queryByRole("dialog", { name: /Review paste to/ })).toBeNull();
    expect(streams[0]!.stream.send).not.toHaveBeenCalled();
  });

  it("hides a paste under review while another section is shown, and keeps what was edited in it", async () => {
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: async () => ({ streamTicket: "one-time" }) };
    const terminalOnScreen = (onScreen: boolean) => <TerminalView session={session} api={api} onScreen={onScreen} />;
    const { rerender } = render(terminalOnScreen(true));
    await waitFor(() => expect(streams).toHaveLength(1));
    fireEvent.paste(document.querySelector<HTMLElement>("[data-terminal-host]")!, { clipboardData: { getData: () => "echo one\necho two" } });
    const review = await screen.findByRole("dialog", { name: "Review paste to localhost" });
    const edited = within(review).getByRole("textbox");
    fireEvent.change(edited, { target: { value: "echo one\necho three" } });

    rerender(terminalOnScreen(false));
    expect(review).not.toBeVisible();

    rerender(terminalOnScreen(true));
    expect(review).toBeVisible();
    expect(edited).toHaveValue("echo one\necho three");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Review paste to localhost" })).toBeNull();
  });

  it("keeps a pending paste while the program in the terminal redraws", async () => {
    renderView();
    await waitFor(() => expect(streams).toHaveLength(1));
    const host = document.querySelector<HTMLElement>("[data-terminal-host]")!;
    fireEvent.paste(host, { clipboardData: { getData: () => "echo one\necho two" } });
    expect(await screen.findByRole("dialog", { name: "Review paste to localhost" })).toBeVisible();

    streams[0]!.handlers.onOutput(new TextEncoder().encode("\x1b[2J\x1b[H⠋ Thinking…"));

    expect(screen.getByRole("dialog", { name: "Review paste to localhost" })).toBeVisible();
    expect(streams[0]!.stream.send).not.toHaveBeenCalled();
  });

  it("invalidates a pending paste when a reconnect replaces the shell", async () => {
    renderView();
    await waitFor(() => expect(streams).toHaveLength(1));
    const host = document.querySelector<HTMLElement>("[data-terminal-host]")!;
    fireEvent.paste(host, { clipboardData: { getData: () => "echo one\necho two" } });
    expect(await screen.findByRole("dialog", { name: "Review paste to localhost" })).toBeVisible();

    act(() => streams[0]!.handlers.onShellReplaced());

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Review paste to localhost" })).toBeNull());
    expect(streams[0]!.stream.send).not.toHaveBeenCalled();
  });

  it("invalidates a pending paste when the connection to the terminal drops", async () => {
    renderView();
    await waitFor(() => expect(streams).toHaveLength(1));
    const host = document.querySelector<HTMLElement>("[data-terminal-host]")!;
    fireEvent.paste(host, { clipboardData: { getData: () => "echo one\necho two" } });
    expect(await screen.findByRole("dialog", { name: "Review paste to localhost" })).toBeVisible();

    act(() => streams[0]!.handlers.onClose());

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Review paste to localhost" })).toBeNull());
    expect(streams[0]!.stream.send).not.toHaveBeenCalled();
  });

  it("opens the working directory announced through OSC 7 in SFTP", async () => {
    const onOpenRemotePath = vi.fn();
    render(<TerminalView session={{
      ...session,
      kind: "ssh",
      alias: "bastion",
      title: "bastion",
    }} onOpenRemotePath={onOpenRemotePath} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    streams[0]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false });
    streams[0]!.handlers.onOutput(new TextEncoder().encode("\x1b]7;file://bastion/srv/app\x07"));

    await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
    await waitFor(() => expect(screen.getByRole("menuitem", { name: "Open current directory in SFTP" })).toBeEnabled());
    await userEvent.click(screen.getByRole("menuitem", { name: "Open current directory in SFTP" }));

    expect(onOpenRemotePath).toHaveBeenCalledWith("bastion", "/srv/app", "browse");
  });

  describe("シェルが知らせた作業フォルダ", () => {
    const bastion: TerminalSession = { ...session, kind: "ssh", alias: "bastion", title: "bastion" };

    // renderBastion は、bastion のターミナルを shown の状態で描き、シェルが作業フォルダを知らせたあとの画面を返す。show は、
    // 一覧か設定が変わったあとの画面に描き直す。
    async function renderBastion(shown: TerminalSession) {
      const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
      const view = (next: TerminalSession, osc52Enabled: boolean) => <TerminalView session={next} osc52Enabled={osc52Enabled} onOpenRemotePath={() => {}} api={api} />;
      const { rerender } = render(view(shown, false));
      await waitFor(() => expect(streams).toHaveLength(1));
      await act(async () => {
        streams[0]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false });
        streams[0]!.handlers.onOutput(new TextEncoder().encode("\x1b]7;file://bastion/srv/app\x07"));
        await new Promise((resolve) => setTimeout(resolve, outputWrittenMs));
      });
      return { show: (next: TerminalSession, osc52Enabled = false) => rerender(view(next, osc52Enabled)) };
    }

    async function directoryCanBeOpened(): Promise<boolean> {
      await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
      return screen.queryByRole("menuitem", { name: "Open current directory in SFTP" }) !== null;
    }

    it.each(["connecting", "reconnecting"] as const)("%s のあいだに届いても、一覧が「接続済み」になったあとも使える", async (state) => {
      const { show } = await renderBastion({ ...bastion, state });
      show(bastion);
      expect(await directoryCanBeOpened()).toBe(true);
    });

    it("OSC 52 の設定を切り替えても、使える", async () => {
      const { show } = await renderBastion(bastion);
      show(bastion, true);
      expect(await directoryCanBeOpened()).toBe(true);
    });

    it("シェルとの接続が切れると、忘れる", async () => {
      const { show } = await renderBastion(bastion);
      show({ ...bastion, state: "reconnecting" });
      show(bastion);
      expect(await directoryCanBeOpened()).toBe(false);
    });

    it("一覧が切れたことを伝える前に別のシェルへ替わっても、忘れる", async () => {
      await renderBastion(bastion);
      act(() => streams[0]!.handlers.onShellReplaced());
      expect(await directoryCanBeOpened()).toBe(false);
    });
  });

  it("shows the current SSH hop and connection phase in the header", () => {
    render(<TerminalView session={{
      ...session, kind: "ssh", alias: "destination", title: "destination", state: "connecting",
      progress: {
        phase: "host_key", alias: "bastion", hostName: "192.0.2.10", user: "ops", hop: 1, hops: 2,
      },
    }} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);

    expect(screen.getByText("checking the host key for bastion · 1/2")).toBeVisible();
  });

  it("lets the user stop the automatic reconnect while it is waiting", async () => {
    const onStopReconnect = vi.fn().mockResolvedValue(true);
    render(<TerminalView session={{
      ...session, kind: "ssh", alias: "tv", title: "tv", state: "reconnecting",
      reconnect: { attempt: 2, limit: 5, retryAt: "2026-09-18T00:00:10Z", problem: "reconnect_failed" },
    }} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} onStopReconnect={onStopReconnect} />);

    // 知らせは1つだけで、帯とカードは同じことを言わない。
    const pill = document.querySelector<HTMLElement>("[data-offline-pill]")!;
    expect(pill).toHaveTextContent("Reconnecting");
    expect(pill).toHaveTextContent("2/5, connecting…");
    expect(screen.getAllByRole("button", { name: "Stop" })).toHaveLength(1);
    await userEvent.click(within(pill).getByRole("button", { name: "Stop" }));
    expect(onStopReconnect).toHaveBeenCalledOnce();
  });

  it("shows the title the terminal set together with the alias, without SSH noise", () => {
    render(<TerminalView session={{
      ...session, kind: "ssh", alias: "orchid", title: "vim notes.md",
      presentation: { displayTitle: "vim notes.md", titleSource: "terminal", titlePinned: false },
    }} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) }} />);

    expect(screen.getByText("vim notes.md")).toBeVisible();
    expect(screen.getByText("orchid")).toBeVisible();
    expect(screen.getByText("connected")).toBeVisible();
    expect(screen.queryByText(/SSH ·/)).toBeNull();
  });

  it("says that it is retrying, counts down and reattaches on its own", async () => {
    const reset = vi.spyOn(Terminal.prototype, "reset");
    const ticket = renderView();
    await waitFor(() => expect(streams).toHaveLength(1));
    streams[0]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false });
    streams[0]!.handlers.onOutput(new TextEncoder().encode("first"));
    expect(reset).not.toHaveBeenCalled();

    vi.useFakeTimers({ shouldAdvanceTime: true });
    streams[0]!.handlers.onClose();

    expect(await screen.findByText(/attempt 2 in 1s/)).toBeVisible();
    // 切れているあいだ、ターミナルは最後の画面を薄く見せる。
    expect(document.querySelector("[data-terminal-host]")).toHaveAttribute("data-offline");
    await vi.advanceTimersByTimeAsync(1000);
    await waitFor(() => expect(ticket).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(streams).toHaveLength(2));
    expect(ticket).toHaveBeenLastCalledWith("a", 5);
    expect(reset).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText(/attempt/)).toBeNull());
    expect(document.querySelector("[data-terminal-host]")).not.toHaveAttribute("data-offline");
    // つながり直したことを少しのあいだ言い、そのあと消える。
    expect(document.querySelector("[data-offline-pill]")).toHaveTextContent("Connected");
    await vi.advanceTimersByTimeAsync(2_000);
    await waitFor(() => expect(screen.queryByText("Connected")).toBeNull());
  });

  it("goes on without a notice when the engine no longer has the output from while the link was offline", async () => {
    const write = vi.spyOn(Terminal.prototype, "write");
    const ticket = renderView();
    await waitFor(() => expect(streams).toHaveLength(1));
    streams[0]!.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false });
    streams[0]!.handlers.onOutput(new TextEncoder().encode("first"));

    vi.useFakeTimers({ shouldAdvanceTime: true });
    streams[0]!.handlers.onClose();
    await vi.advanceTimersByTimeAsync(1000);
    await waitFor(() => expect(ticket).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(streams).toHaveLength(2));
    streams[1]!.handlers.onReplay({ start: 4096, next: 4096, end: 4096, truncated: true });

    await waitFor(() => expect(write).toHaveBeenCalledWith("\u0018", expect.any(Function)));
    expect(screen.queryByText(/replay buffer/)).toBeNull();
  });

  it("restarts byte decoding when the replay starts after the session's oldest output", async () => {
    const write = vi.spyOn(Terminal.prototype, "write");
    renderView();
    await waitFor(() => expect(streams).toHaveLength(1));

    streams[0]!.handlers.onReplay({ start: 4096, next: 4096, end: 4096, truncated: true });

    await waitFor(() => expect(write).toHaveBeenCalledWith("\u0018", expect.any(Function)));
  });

  it("connects at once when asked instead of waiting out the delay", async () => {
    const ticket = renderView();
    await waitFor(() => expect(streams).toHaveLength(1));

    streams[0]!.handlers.onClose();
    await userEvent.click(await screen.findByRole("button", { name: "Now" }));

    await waitFor(() => expect(ticket).toHaveBeenCalledTimes(2));
  });

  it("stops retrying when told to, and offers the way back", async () => {
    const ticket = renderView();
    await waitFor(() => expect(streams).toHaveLength(1));

    vi.useFakeTimers({ shouldAdvanceTime: true });
    streams[0]!.handlers.onClose();
    await userEvent.click(await screen.findByRole("button", { name: "Stop" }));

    expect(screen.getAllByText("Retrying stopped")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(ticket).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(ticket).toHaveBeenCalledTimes(2));
  });

  it("does not retry a session that is gone", async () => {
    const ticket = vi.fn(async () => {
      throw new ApiError("terminal_session_not_found", 404, null);
    });
    render(<TerminalView session={session} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: ticket }} />);

    expect(await screen.findByText(/no longer has this session/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  });

  it("does not retry after the program exited", async () => {
    const ticket = renderView();
    await waitFor(() => expect(streams).toHaveLength(1));

    streams[0]!.handlers.onExit({ code: 0, signal: "" });
    streams[0]!.handlers.onClose();

    expect(screen.queryByText(/Attempt/)).toBeNull();
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it("offers an explicit reconnect inside an exited SSH terminal and reattaches", async () => {
    const ticket = vi.fn(async () => ({ streamTicket: "one-time" }));
    const onReconnect = vi.fn().mockResolvedValue(true);
    render(<TerminalView session={{ ...session, kind: "ssh", alias: "bastion", title: "bastion", state: "exited", exited: { code: 255, signal: "", at: "2026-08-26T01:00:00Z" } }} api={{ streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: ticket }} onReconnect={onReconnect} />);
    await waitFor(() => expect(ticket).toHaveBeenCalledTimes(1));

    expect(document.querySelector("[data-offline-pill]")).toHaveTextContent("Session endedexited 255");
    await userEvent.click(screen.getByRole("button", { name: "Reconnect" }));

    expect(onReconnect).toHaveBeenCalledOnce();
    await waitFor(() => expect(ticket).toHaveBeenCalledTimes(2));
  });

  it("keeps the reconnect action in the terminal when the attempt is refused", async () => {
    const onReconnect = vi.fn().mockResolvedValue(false);
    render(<TerminalView session={{ ...session, kind: "ssh", alias: "bastion", title: "bastion", state: "exited", exited: { code: 255, signal: "", at: "2026-08-26T01:00:00Z" } }} onReconnect={onReconnect} />);

    await userEvent.click(await screen.findByRole("button", { name: "Reconnect" }));

    // 1つの知らせが失敗を言い、もう一度［再接続］を出す。
    expect(await screen.findByText(/Could not reconnect/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeEnabled();
  });

  it("does not offer SSH reconnect for an exited local shell", () => {
    render(<TerminalView session={{ ...session, state: "exited", exited: { code: 0, signal: "", at: "2026-08-26T01:00:00Z" } }} onReconnect={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  });

  describe("［ターミナルを再読み込み］", () => {
    it("PCでは、ヘッダーのボタンにだけ出し、「…」のメニューには重ねて出さない", async () => {
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));

      expect(screen.getByRole("button", { name: "Reload terminal" })).toBeVisible();
      await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
      expect(screen.getByRole("menuitem", { name: "Save scrollback to a file" })).toBeVisible();
      expect(screen.queryByRole("menuitem", { name: "Reload terminal" })).toBeNull();
    });

    // cutNames は、名前の文字が入りきらず「…」で切れているヘッダーを真似る。jsdom は幅を測らず、どれも 0 と答えるためである。
    function cutNames() {
      const width = { text: 300, room: 200 };
      vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(width.text);
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(width.room);
    }

    it("ヘッダーに出すと名前が切れるときは「…」のメニューに出し、そこから作り直せる", async () => {
      cutNames();
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));

      expect(screen.queryByRole("button", { name: "Reload terminal" })).toBeNull();
      expect(screen.getByRole("button", { name: "Find" })).toBeVisible();
      await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Reload terminal" }));

      await waitFor(() => expect(streams).toHaveLength(2));
    });

    it("セッションに何も送らずに、ターミナルを作り直して出力を最初から受け取り直す", async () => {
      const ticket = renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      const first = streams[0]!;
      act(() => {
        first.handlers.onReplay({ start: 0, next: 0, end: 0, truncated: false });
        first.handlers.onOutput(new TextEncoder().encode("before"));
      });
      const drawn = document.querySelector(".xterm");

      await userEvent.click(screen.getByRole("button", { name: "Reload terminal" }));
      await waitFor(() => expect(streams).toHaveLength(2));

      expect(first.stream.close).toHaveBeenCalled();
      expect(first.stream.send).not.toHaveBeenCalled();
      // 続きの位置を渡さないので、エンジンは画面と残っている出力を送り直す。
      expect(ticket).toHaveBeenLastCalledWith("a", undefined);
      expect(document.querySelectorAll(".xterm")).toHaveLength(1);
      expect(document.querySelector(".xterm")).not.toBe(drawn);
    });

    it("スマホではヘッダーに出さず「…」のメニューに出し、入力欄に書きかけた文と、指でのタップを残す", async () => {
      touchScreen({ phone: true });
      renderView();
      await waitFor(() => expect(streams).toHaveLength(1));
      const field = screen.getByRole("textbox", { name: "Text to send to the terminal" });
      await waitFor(() => expect(field).toBeEnabled());
      await userEvent.type(field, "git status");

      expect(screen.queryByRole("button", { name: "Reload terminal" })).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Reload terminal" }));
      await waitFor(() => expect(streams).toHaveLength(2));

      expect(field).toHaveValue("git status");
      expect(document.querySelectorAll(".sshc-select-overlay")).toHaveLength(1);
      field.blur();
      tap(document.querySelector(".sshc-select-overlay")!);
      expect(field).toHaveFocus();
    });
  });

  it("saves the scrollback under the name the session has when it is saved", async () => {
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    const { rerender } = render(<TerminalView session={session} api={api} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0]!.handlers.onOutput(new TextEncoder().encode("built\r\n"));
      await new Promise((resolve) => setTimeout(resolve, outputWrittenMs));
    });

    rerender(<TerminalView session={{ ...session, title: "build" }} api={api} />);
    await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Save scrollback to a file" }));

    await waitFor(() => expect(savedNames).toHaveLength(1));
    expect(savedNames[0]).toMatch(/^build-/);
  });

  it("入力欄の読み上げ名を画面の言語で付け、開いたあとに言語を変えると付け直す", async () => {
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    render(
      <LanguageProvider initial="en">
        <ChooseJapanese />
        <TerminalView session={session} api={api} />
      </LanguageProvider>,
    );
    const input = screen.getByRole("textbox", { name: "Terminal input" });

    await userEvent.click(screen.getByRole("button", { name: "Japanese" }));

    expect(input).toHaveAccessibleName("ターミナルへの入力");
  });

  it("コピーを断られた知らせは、次にコピーできると残らない", async () => {
    renderView();
    await waitFor(() => expect(streams).toHaveLength(1));
    await act(async () => {
      streams[0]!.handlers.onOutput(new TextEncoder().encode("built\r\n"));
      await new Promise((resolve) => setTimeout(resolve, outputWrittenMs));
    });
    const copyContext = async () => {
      await userEvent.click(screen.getByRole("button", { name: "More terminal actions" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Copy recent terminal context" }));
    };
    const writeText = vi.spyOn(clipboard, "writeText");
    try {
      writeText.mockRejectedValueOnce(new Error("clipboard_refused"));
      await copyContext();
      expect(await screen.findByText("The clipboard could not be accessed.")).toBeVisible();

      writeText.mockResolvedValueOnce(undefined);
      await copyContext();
      expect(await screen.findByText("Recent terminal context copied.")).toBeVisible();
      expect(screen.queryByText("The clipboard could not be accessed.")).toBeNull();
    } finally {
      writeText.mockRestore();
    }
  });

  it("says what happens in the terminal in the language chosen after it was opened", async () => {
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    render(
      <LanguageProvider initial="en">
        <ChooseJapanese />
        <TerminalView session={session} api={api} />
      </LanguageProvider>,
    );
    await waitFor(() => expect(streams).toHaveLength(1));

    await userEvent.click(screen.getByRole("button", { name: "Japanese" }));
    act(() => streams[0]!.handlers.onSkipped(0));

    expect(await screen.findByText(/再生バッファに残っていない部分をスキップしました/)).toBeVisible();
  });

  it("reports the exit to the handler it has when the program exits", async () => {
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender } = render(<TerminalView session={session} api={api} onExit={first} />);
    await waitFor(() => expect(streams).toHaveLength(1));

    rerender(<TerminalView session={session} api={api} onExit={latest} />);
    act(() => streams[0]!.handlers.onExit({ code: 0, signal: "" }));

    expect(latest).toHaveBeenCalledOnce();
    expect(first).not.toHaveBeenCalled();
  });

  it("leaves the focus in a field being typed in when it appears after its session was opened", async () => {
    const focus = vi.spyOn(Terminal.prototype, "focus");
    const name = document.createElement("input");
    document.body.append(name);
    name.focus();
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    try {
      const { rerender } = render(<TerminalView session={session} api={api} active focusRequest={1} />);
      await waitFor(() => expect(streams).toHaveLength(1));
      expect(focus).not.toHaveBeenCalled();
      expect(name).toHaveFocus();

      // 出ているセッションを選ぶのは、そこへ打つための操作なので、フォーカスを取る。
      rerender(<TerminalView session={session} api={api} active focusRequest={2} />);
      expect(focus).toHaveBeenCalledOnce();
    } finally {
      name.remove();
      focus.mockRestore();
    }
  });

  it("takes the focus from another terminal when its session is opened", async () => {
    const focus = vi.spyOn(Terminal.prototype, "focus");
    const other = document.createElement("div");
    other.dataset.terminalHost = "";
    const otherInput = document.createElement("textarea");
    other.append(otherInput);
    document.body.append(other);
    otherInput.focus();
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: vi.fn(async () => ({ streamTicket: "one-time" })) };
    try {
      render(<TerminalView session={session} api={api} active focusRequest={1} />);
      expect(focus).toHaveBeenCalled();
    } finally {
      other.remove();
      focus.mockRestore();
    }
  });

  it("focuses a terminal whose session was connected again before its stream attached", async () => {
    const focus = vi.spyOn(Terminal.prototype, "focus");
    let issue: (ticket: { streamTicket: string }) => void = () => {};
    const api = {
      streamPath: "/terminal/stream",
      terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(),
      terminalStreamTicket: vi.fn(() => new Promise<{ streamTicket: string }>((resolve) => { issue = resolve; })),
    };
    try {
      const { rerender } = render(<TerminalView session={{ ...session, state: "exited", exited: { code: 0, signal: "", at: "2026-08-26T01:00:00Z" } }} api={api} />);
      rerender(<TerminalView session={session} api={api} />);
      await act(async () => issue({ streamTicket: "one-time" }));

      await waitFor(() => expect(streams).toHaveLength(1));
      expect(focus).toHaveBeenCalled();
    } finally {
      focus.mockRestore();
    }
  });

  it("attaches again when the session it showed as ended is connected again elsewhere", async () => {
    const ticket = vi.fn(async () => ({ streamTicket: "one-time" }));
    const api = { streamPath: "/terminal/stream", terminalSessionDirectory: async () => null, terminalSessionConversation: async () => null, attachTerminalSessionConversationImage: async () => "", terminalSessionConversationImage: async () => new Blob(), terminalStreamTicket: ticket };
    const ssh: TerminalSession = { ...session, kind: "ssh", alias: "bastion", title: "bastion" };
    const { rerender } = render(<TerminalView session={ssh} api={api} />);
    await waitFor(() => expect(streams).toHaveLength(1));
    act(() => streams[0]!.handlers.onExit({ code: 255, signal: "" }));
    rerender(<TerminalView session={{ ...ssh, state: "exited", exited: { code: 255, signal: "", at: "2026-08-26T01:00:00Z" } }} api={api} />);

    // Another browser reconnected it: the list says so, and nothing was pressed here.
    rerender(<TerminalView session={{ ...ssh, state: "connecting" }} api={api} />);

    await waitFor(() => expect(ticket).toHaveBeenCalledTimes(2));
  });
});
