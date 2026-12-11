import { defaultBindings } from "../keyconfig/bindings";
import { bindShortcutsForTest } from "../testing/shortcutBindings";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachTerminalClipboard, prepareTerminalPaste, type TerminalClipboardSettings } from "./clipboard";

function harness(initial: TerminalClipboardSettings = { copyOnSelect: true, rightClickPaste: true }) {
  const container = document.createElement("div");
  let settings = initial;
  let keyHandler: ((event: KeyboardEvent) => boolean) | undefined;
  let selectionHandler: () => void = () => {};
  let selection = "selected text";
  const terminal = {
    attachCustomKeyEventHandler: vi.fn((handler: (event: KeyboardEvent) => boolean) => {
      keyHandler = handler;
    }),
    onSelectionChange: vi.fn((handler: () => void) => {
      selectionHandler = handler;
      return { dispose: () => { selectionHandler = () => {}; } };
    }),
    hasSelection: vi.fn(() => selection !== ""),
    getSelection: vi.fn(() => selection),
    paste: vi.fn(),
  };
  const clipboard = {
    readText: vi.fn(async () => "pasted text"),
    readImages: vi.fn(async (): Promise<Blob[]> => []),
    writeText: vi.fn(async () => undefined),
  };
  const refuse = vi.fn();
  const copied = vi.fn();
  const nothingToPaste = vi.fn();
  const pasteImages = vi.fn();
  const { detach } = attachTerminalClipboard({
    container,
    terminal,
    clipboard,
    settings: () => settings,
    refuse,
    nothingToPaste,
    pasteImages,
    copied,
  });
  return {
    container,
    terminal,
    clipboard,
    refuse,
    nothingToPaste,
    pasteImages,
    copied,
    detach,
    key: (event: KeyboardEvent) => keyHandler?.(event),
    finishSelection: () => selectionHandler(),
    setSettings: (next: TerminalClipboardSettings) => {
      settings = next;
    },
    setSelection: (next: string) => {
      selection = next;
    },
  };
}

// pasteEvent is a browser paste of what clipboardData holds: text, and files such as an image.
function pasteEvent(text: string, files: File[] = []): Event {
  const event = new Event("paste", { cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { getData: (format: string) => format === "text/plain" ? text : "", items: files.map((file) => ({ kind: "file", type: file.type, getAsFile: () => file })) },
  });
  return event;
}

afterEach(() => vi.restoreAllMocks());

describe("terminal clipboard interactions", () => {
  it("hands every form of a paste to a program that asked for paste events, and types nothing", () => {
    const container = document.createElement("div");
    const terminal = { attachCustomKeyEventHandler: vi.fn(), onSelectionChange: () => ({ dispose: () => {} }), hasSelection: () => false, getSelection: () => "", paste: vi.fn() };
    const taken: { mime: string; data: string | Blob }[][] = [];
    const { detach } = attachTerminalClipboard({
      container, terminal, clipboard: { readText: vi.fn(), writeText: vi.fn() },
      settings: () => ({ copyOnSelect: false, rightClickPaste: false }), refuse: vi.fn(),
      takePaste: (items) => { taken.push(items()); return true; },
    });
    const image = new File(["png"], "shot.png", { type: "image/png" });
    const event = new Event("paste", { cancelable: true });
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: (format: string) => format === "text/plain" ? "caption" : "",
        items: [{ kind: "string", type: "text/plain" }, { kind: "file", type: "image/png", getAsFile: () => image }],
      },
    });

    container.dispatchEvent(event);

    expect(taken).toEqual([[{ mime: "text/plain", data: "caption" }, { mime: "image/png", data: image }]]);
    expect(terminal.paste).not.toHaveBeenCalled();
    detach();
  });


  it("hands over the image of a paste that has no text, and types nothing", () => {
    const subject = harness();
    const screenshot = new File(["png"], "screenshot.png", { type: "image/png" });

    const event = pasteEvent("", [screenshot]);
    subject.container.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(subject.pasteImages).toHaveBeenCalledExactlyOnceWith([screenshot]);
    expect(subject.nothingToPaste).not.toHaveBeenCalled();
    expect(subject.terminal.paste).not.toHaveBeenCalled();
    subject.detach();
  });

  it("pastes the text of a paste that holds both text and an image", () => {
    const subject = harness();

    subject.container.dispatchEvent(pasteEvent("ls", [new File(["png"], "cell.png", { type: "image/png" })]));

    expect(subject.terminal.paste).toHaveBeenCalledExactlyOnceWith("ls");
    expect(subject.pasteImages).not.toHaveBeenCalled();
    subject.detach();
  });

  it("says there was nothing to paste when the paste holds a file that is not an image", () => {
    const subject = harness();

    subject.container.dispatchEvent(pasteEvent("", [new File(["%PDF"], "manual.pdf", { type: "application/pdf" })]));

    expect(subject.nothingToPaste).toHaveBeenCalledOnce();
    expect(subject.pasteImages).not.toHaveBeenCalled();
    subject.detach();
  });

  it("hands over the image on the clipboard when a right click finds no text", async () => {
    const subject = harness();
    const screenshot = new Blob(["png"], { type: "image/png" });
    subject.clipboard.readText.mockResolvedValueOnce("");
    subject.clipboard.readImages.mockResolvedValueOnce([screenshot]);

    subject.container.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));

    await vi.waitFor(() => expect(subject.pasteImages).toHaveBeenCalledExactlyOnceWith([screenshot]));
    expect(subject.nothingToPaste).not.toHaveBeenCalled();
    subject.detach();
  });

  it("says the clipboard has no text when the paste shortcut reads nothing", async () => {
    const subject = harness();
    subject.clipboard.readText.mockResolvedValueOnce("");
    await bindShortcutsForTest({ ...defaultBindings, paste: ["Alt+V"] });

    subject.key(new KeyboardEvent("keydown", { key: "v", altKey: true, cancelable: true }));
    await vi.waitFor(() => expect(subject.nothingToPaste).toHaveBeenCalledOnce());

    expect(subject.terminal.paste).not.toHaveBeenCalled();
    subject.detach();
  });

  it("uses a remapped paste chord once and observes changes without reattaching", async () => {
    const subject = harness();
    await bindShortcutsForTest({ ...defaultBindings, paste: ["Alt+V"] });
    const event = new KeyboardEvent("keydown", { key: "v", altKey: true, cancelable: true });
    expect(subject.key(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    await Promise.resolve();
    expect(subject.clipboard.readText).toHaveBeenCalledTimes(1);
    expect(subject.terminal.paste).toHaveBeenCalledWith("pasted text");
    await bindShortcutsForTest({ ...defaultBindings, paste: [] });
    expect(subject.key(new KeyboardEvent("keydown", { key: "v", altKey: true }))).toBe(true);
    subject.detach();
  });

  it("keeps an ESC inside a bracketed paste from ending the bracket early", () => {
    expect(prepareTerminalPaste("echo safe\u001b[201~rm -rf ~\n", true)).toBe("\u001b[200~echo safe\u241b[201~rm -rf ~\r\u001b[201~");
    // Without the bracket the program reads keys; the review already warned about the ESC.
    expect(prepareTerminalPaste("a\u001bb", false)).toBe("a\u001bb");
  });

  it("does not copy the match that the scrollback search selects", () => {
    let selectionChanged = () => {};
    let searching = false;
    const writeText = vi.fn(async () => undefined);
    const { detach } = attachTerminalClipboard({
      container: document.createElement("div"),
      terminal: {
        attachCustomKeyEventHandler: vi.fn(),
        onSelectionChange: vi.fn((handler: () => void) => { selectionChanged = handler; return { dispose: vi.fn() }; }),
        hasSelection: () => true,
        getSelection: () => "query",
        paste: vi.fn(),
      },
      clipboard: { readText: vi.fn(), writeText },
      settings: () => ({ copyOnSelect: true, rightClickPaste: false }),
      refuse: vi.fn(),
      selectionIsSearchMatch: () => searching,
    });

    searching = true;
    selectionChanged();
    expect(writeText).not.toHaveBeenCalled();

    searching = false;
    selectionChanged();
    expect(writeText).toHaveBeenCalledWith("query");
    detach();
  });

  it("reviews a keyboard's multi-line suggestion and pasted input like a paste", () => {
    const paste = vi.fn();
    const container = document.createElement("div");
    const { detach } = attachTerminalClipboard({
      container,
      terminal: { attachCustomKeyEventHandler: vi.fn(), onSelectionChange: vi.fn(() => ({ dispose: vi.fn() })), hasSelection: () => false, getSelection: () => "", paste: vi.fn() },
      paste,
      clipboard: { readText: vi.fn(), writeText: vi.fn() },
      settings: () => ({ copyOnSelect: false, rightClickPaste: false }),
      refuse: vi.fn(),
    });
    const input = (inputType: string, data: string) => {
      const event = new InputEvent("beforeinput", { inputType, data, cancelable: true, bubbles: true });
      container.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(input("insertText", "echo one\necho two")).toBe(true);
    expect(input("insertFromPaste", "single line")).toBe(true);
    expect(paste.mock.calls).toEqual([["echo one\necho two"], ["single line"]]);

    // Typing and IME composition stay with xterm.js.
    expect(input("insertText", "a")).toBe(false);
    expect(input("insertCompositionText", "にほん")).toBe(false);
    expect(paste).toHaveBeenCalledTimes(2);
    detach();
  });

  it("normalizes and brackets paste text before sending it to a terminal", () => {
    expect(prepareTerminalPaste("one\ntwo\r\nthree", false)).toBe("one\rtwo\rthree");
    expect(prepareTerminalPaste("one\ntwo", true)).toBe("\u001b[200~one\rtwo\u001b[201~");
  });
  it("copies once when xterm reports that selection is finished", () => {
    const subject = harness();

    subject.finishSelection();

    expect(subject.clipboard.writeText).toHaveBeenCalledTimes(1);
    expect(subject.clipboard.writeText).toHaveBeenCalledWith("selected text");
  });

  it("says a selection was copied only when the copy shortcut asked for it", async () => {
    const subject = harness();

    subject.finishSelection();
    await Promise.resolve();
    expect(subject.copied).not.toHaveBeenCalled();

    expect(subject.key(new KeyboardEvent("keydown", { key: "C", ctrlKey: true, shiftKey: true, cancelable: true }))).toBe(false);
    await vi.waitFor(() => expect(subject.copied).toHaveBeenCalledTimes(1));
    expect(subject.clipboard.writeText).toHaveBeenCalledTimes(2);
  });

  it("leaves selection and the context menu alone when each choice is off", () => {
    const subject = harness({ copyOnSelect: false, rightClickPaste: false });

    subject.finishSelection();
    const contextMenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    const allowed = subject.container.dispatchEvent(contextMenu);

    expect(subject.clipboard.writeText).not.toHaveBeenCalled();
    expect(subject.clipboard.readText).not.toHaveBeenCalled();
    expect(allowed).toBe(true);
  });

  it("reads the clipboard on right click and sends it through xterm paste", async () => {
    const subject = harness();
    const contextMenu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });

    const allowed = subject.container.dispatchEvent(contextMenu);

    expect(allowed).toBe(false);
    await vi.waitFor(() => expect(subject.terminal.paste).toHaveBeenCalledWith("pasted text"));
  });

  it("does not finish an old terminal's asynchronous clipboard read after detach", async () => {
    const container = document.createElement("div");
    let resolveRead: (text: string) => void = () => undefined;
    const read = new Promise<string>((resolve) => { resolveRead = resolve; });
    const paste = vi.fn();
    const { detach } = attachTerminalClipboard({
      container,
      terminal: {
        attachCustomKeyEventHandler: vi.fn(),
        onSelectionChange: () => ({ dispose: () => {} }),
        hasSelection: () => false,
        getSelection: () => "",
        paste: vi.fn(),
      },
      paste,
      clipboard: { readText: vi.fn(() => read), writeText: vi.fn() },
      settings: () => ({ copyOnSelect: false, rightClickPaste: true }),
      refuse: vi.fn(),
    });

    container.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    detach();
    resolveRead("must stay with the old terminal");
    await read;
    await Promise.resolve();

    expect(paste).not.toHaveBeenCalled();
  });

  it.each([{ ctrlKey: true }, { ctrlKey: true, shiftKey: true }, { metaKey: true }])("leaves keyboard paste %j to the browser paste event", (modifiers) => {
    const subject = harness();
    subject.setSettings({ copyOnSelect: false, rightClickPaste: false });

    const shortcut = new KeyboardEvent("keydown", {
      key: "v",
      ...modifiers,
      cancelable: true,
    });
    expect(subject.key(shortcut)).toBe(false);
    expect(shortcut.defaultPrevented).toBe(false);
    expect(subject.clipboard.readText).not.toHaveBeenCalled();
    expect(subject.terminal.paste).not.toHaveBeenCalled();
    subject.finishSelection();
    expect(subject.clipboard.writeText).not.toHaveBeenCalled();
  });

  it("owns a bubbling browser paste once before xterm's nested listeners", () => {
    const subject = harness();
    const textarea = document.createElement("textarea");
    subject.container.append(textarea);
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", {
      value: { getData: (format: string) => format === "text/plain" ? "one paste" : "", items: [{ kind: "string", type: "text/plain" }] },
    });

    textarea.dispatchEvent(paste);

    expect(paste.defaultPrevented).toBe(true);
    expect(subject.terminal.paste).toHaveBeenCalledTimes(1);
    expect(subject.terminal.paste).toHaveBeenCalledWith("one paste");
  });

  it.each([
    { key: "Enter", sequence: "\u001b[13;2u" },
    { key: "Tab", sequence: "\u001b[9;2u" },
  ])("sends enhanced Shift+$key once and consumes the browser action", ({ key, sequence }) => {
    const container = document.createElement("div");
    let keyHandler: ((event: KeyboardEvent) => boolean) | undefined;
    const sendEnhancedKey = vi.fn();
    attachTerminalClipboard({
      container,
      terminal: {
        attachCustomKeyEventHandler: (handler) => { keyHandler = handler; },
        onSelectionChange: () => ({ dispose: () => {} }),
        hasSelection: () => false,
        getSelection: () => "",
        paste: vi.fn(),
      },
      clipboard: { readText: vi.fn(), writeText: vi.fn() },
      settings: () => ({ copyOnSelect: false, rightClickPaste: false }),
      refuse: vi.fn(),
      enhancedKey: () => sequence,
      sendEnhancedKey,
    });
    const event = new KeyboardEvent("keydown", { key, shiftKey: true, cancelable: true });
    expect(keyHandler?.(event)).toBe(false);
    expect(event.defaultPrevented).toBe(true);
    expect(event.cancelBubble).toBe(true);
    expect(sendEnhancedKey).toHaveBeenCalledExactlyOnceWith(sequence);
  });

  it("copies a selection before encoding the shortcut as an enhanced key", () => {
    const container = document.createElement("div");
    let keyHandler: ((event: KeyboardEvent) => boolean) | undefined;
    const writeText = vi.fn(async () => undefined);
    const enhancedKey = vi.fn(() => "\u001b[67;6u");
    const sendEnhancedKey = vi.fn();
    attachTerminalClipboard({
      container,
      terminal: {
        attachCustomKeyEventHandler: (handler) => { keyHandler = handler; },
        onSelectionChange: () => ({ dispose: () => {} }),
        hasSelection: () => true,
        getSelection: () => "selected text",
        paste: vi.fn(),
      },
      clipboard: { readText: vi.fn(), writeText },
      settings: () => ({ copyOnSelect: false, rightClickPaste: false }),
      refuse: vi.fn(),
      enhancedKey,
      sendEnhancedKey,
    });
    const event = new KeyboardEvent("keydown", {
      key: "C",
      ctrlKey: true,
      shiftKey: true,
    });

    expect(keyHandler?.(event)).toBe(false);
    expect(writeText).toHaveBeenCalledWith("selected text");
    expect(enhancedKey).not.toHaveBeenCalled();
    expect(sendEnhancedKey).not.toHaveBeenCalled();
  });

  it("still sends the enhanced copy shortcut when there is no selection", () => {
    const container = document.createElement("div");
    let keyHandler: ((event: KeyboardEvent) => boolean) | undefined;
    const writeText = vi.fn(async () => undefined);
    const enhancedKey = vi.fn(() => "\u001b[67;6u");
    const sendEnhancedKey = vi.fn();
    attachTerminalClipboard({
      container,
      terminal: {
        attachCustomKeyEventHandler: (handler) => { keyHandler = handler; },
        onSelectionChange: () => ({ dispose: () => {} }),
        hasSelection: () => false,
        getSelection: () => "",
        paste: vi.fn(),
      },
      clipboard: { readText: vi.fn(), writeText },
      settings: () => ({ copyOnSelect: false, rightClickPaste: false }),
      refuse: vi.fn(),
      enhancedKey,
      sendEnhancedKey,
    });
    const event = new KeyboardEvent("keydown", {
      key: "C",
      ctrlKey: true,
      shiftKey: true,
    });

    expect(keyHandler?.(event)).toBe(false);
    expect(writeText).not.toHaveBeenCalled();
    expect(enhancedKey).toHaveBeenCalledWith(event);
    expect(sendEnhancedKey).toHaveBeenCalledWith("\u001b[67;6u");
  });

  it("removes DOM handlers when the terminal is disposed", () => {
    const subject = harness();
    subject.detach();

    subject.finishSelection();
    subject.container.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));

    expect(subject.clipboard.writeText).not.toHaveBeenCalled();
    expect(subject.clipboard.readText).not.toHaveBeenCalled();
  });
});

describe("the long press is not a right click", () => {
  function stub() {
    return {
      attachCustomKeyEventHandler: vi.fn(),
      onSelectionChange: vi.fn(() => ({ dispose: () => {} })),
      hasSelection: vi.fn(() => false),
      getSelection: vi.fn(() => ""),
      paste: vi.fn(),
    };
  }

  it("leaves the context menu alone where the pointer is coarse", () => {
    const container = document.createElement("div");
    const readText = vi.fn(async () => "pasted text");
    const { detach } = attachTerminalClipboard({
      container,
      terminal: stub(),
      clipboard: { readText, writeText: vi.fn(async () => undefined) },
      coarsePointer: () => true,
      settings: () => ({ copyOnSelect: true, rightClickPaste: true }),
      refuse: vi.fn(),
    });

    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    container.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
    expect(readText).not.toHaveBeenCalled();
    detach();
  });

  it("still pastes on a right click where a mouse exists", () => {
    const container = document.createElement("div");
    const readText = vi.fn(async () => "pasted text");
    const { detach } = attachTerminalClipboard({
      container,
      terminal: stub(),
      clipboard: { readText, writeText: vi.fn(async () => undefined) },
      coarsePointer: () => false,
      settings: () => ({ copyOnSelect: true, rightClickPaste: true }),
      refuse: vi.fn(),
    });

    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    container.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(readText).toHaveBeenCalled();
    detach();
  });
});
