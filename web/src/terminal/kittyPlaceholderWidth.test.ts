import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { alignKittyPlaceholders } from "./kittyPlaceholderWidth";

type Widths = { get(characters: string, bold: boolean, italic: boolean): number };
type InternalTerminal = {
  _core: {
    _renderService: { _renderer: { value: { _widthCache: Widths } }; setRenderer(renderer: unknown): void };
    _createRenderer(): unknown;
  };
};

const placeholder = "\u{10eeee}\u0305\u030d";
const cleanups: (() => void)[] = [];

// jsdom は文字をはからないので、文字の数で幅が変わる canvas を置く。
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
  vi.stubGlobal("OffscreenCanvas", class {
    getContext() {
      return { font: "", measureText: (characters: string) => ({ width: characters.length * 8 }) };
    }
  });
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
});

function openedTerminal() {
  const view = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
  const container = document.body.appendChild(document.createElement("div"));
  view.open(container);
  cleanups.push(() => {
    view.dispose();
    container.remove();
  });
  const core = (view as unknown as InternalTerminal)._core;
  return { view, core, widths: () => core._renderService._renderer.value._widthCache };
}

describe("DOM で描くときの置き場所文字の幅", () => {
  it("空白の幅ではかり、ほかの文字の幅は変えない", () => {
    const { view, widths } = openedTerminal();
    expect(widths().get(placeholder, false, false)).not.toBe(widths().get(" ", false, false));
    const aligned = alignKittyPlaceholders(view);
    cleanups.unshift(() => aligned.dispose());
    expect(widths().get(placeholder, false, false)).toBe(widths().get(" ", false, false));
    expect(widths().get("e\u0301", false, false)).toBe(16);
  });

  it("描き方が替わったあとの幅も、空白の幅ではかる", () => {
    const { view, core, widths } = openedTerminal();
    const aligned = alignKittyPlaceholders(view);
    cleanups.unshift(() => aligned.dispose());
    core._renderService.setRenderer(core._createRenderer());
    expect(widths().get(placeholder, true, false)).toBe(widths().get(" ", true, false));
  });
});
