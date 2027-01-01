import { within } from "@testing-library/react";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createStatusLineTerminal } from "./statusLineTerminal";

// jsdom には、xterm.js が画面の密度を読む matchMedia が無い。
beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined }));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("ステータス行のターミナル", () => {
  it("文字を打てないので、スクリーンリーダーに入力欄として出さない", () => {
    const view = new Terminal({ cols: 20, rows: 4, allowProposedApi: true });
    const container = document.body.appendChild(document.createElement("div"));
    const statusLine = createStatusLineTerminal(view);

    statusLine.open(container);

    expect(container.querySelector("textarea")).not.toBeNull();
    expect(within(container).queryByRole("textbox")).toBeNull();
    statusLine.dispose();
    view.dispose();
    container.remove();
  });
});
