import { describe, expect, it, vi } from "vitest";
import { attachSelectionOverlay, overlayClass, selectionHeldIn } from "./selectionOverlay";

type TapAt = (point: { clientX: number; clientY: number }) => () => boolean;

// tapping は、指が離れたときに押した点で onTap を呼ぶ tapAt である。
function tapping(onTap: (point: { clientX: number; clientY: number }) => boolean): TapAt {
  return (point) => () => onTap(point);
}

// wideCharacters は、試験の中で画面に2マスで描く字である。xterm.js と同じく、右半分は幅0のマスにする。
const wideCharacters = /[\u3000-\u9fff]/u;

function screenCells(line: string) {
  return [...line].flatMap((chars) => {
    const cell = { getChars: () => chars, getWidth: () => (wideCharacters.test(chars) ? 2 : 1) };
    return wideCharacters.test(chars) ? [cell, { getChars: () => "", getWidth: () => 0 }] : [cell];
  });
}

function harness(
  lines: string[],
  tapAt?: TapAt,
  stoppedScrolling?: () => boolean,
) {
  const container = document.createElement("div");
  document.body.appendChild(container);

  const element = document.createElement("div");
  element.className = "xterm";
  const screen = document.createElement("div");
  screen.className = "xterm-screen";
  const rows = document.createElement("div");
  rows.className = "xterm-rows";
  screen.appendChild(rows);
  element.appendChild(screen);
  container.appendChild(element);

  let repaint = () => {};
  const view = {
    element,
    rows: lines.length,
    cols: 40,
    buffer: {
      active: {
        viewportY: 0,
        getLine: (index: number) => {
          const line = lines[index];
          if (line === undefined) return undefined;
          const cells = screenCells(line);
          return { getCell: (x: number) => cells[x] ?? { getChars: () => "", getWidth: () => 1 } };
        },
      },
    },
    focus: vi.fn(),
    blur: vi.fn(),
    onRender: (handler: () => void) => {
      repaint = handler;
      return { dispose: vi.fn() };
    },
  };

  const detach = attachSelectionOverlay(container, view, { tapAt, stoppedScrolling });
  const overlay = container.querySelector(`.${overlayClass}`) as HTMLElement;
  return { container, overlay, view, screen, detach, repaint: () => repaint() };
}

type Finger = { clientX: number; clientY: number; target?: EventTarget };

// touch は、ブラウザと同じ形のタッチのイベントを送る。touches は触れたままの指、changedTouches は離した指である。
function touch(node: HTMLElement, type: string, { touches = [], changedTouches = [] }: { touches?: Finger[]; changedTouches?: Finger[] } = {}) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperty(event, "touches", { value: touches });
  Object.defineProperty(event, "changedTouches", { value: changedTouches });
  node.dispatchEvent(event);
}

describe("attachSelectionOverlay", () => {
  it("hangs the text outside the element that cannot be selected", () => {
    const { container, overlay, detach } = harness(["one", "two"]);
    expect(overlay).not.toBeNull();
    expect(overlay.closest(".xterm")).toBeNull();
    expect(overlay.parentElement).toBe(container);
    detach();
  });

  it("carries the visible rows", () => {
    const { overlay, detach } = harness(["first line", "second line"]);
    expect(overlay.textContent).toBe("first line\nsecond line");
    detach();
  });

  it("keeps a blank row so every row stays on its own line, without the blank cells at the end of a row", () => {
    const { overlay, detach } = harness(["done   ", "", "next"]);
    expect(overlay.textContent).toBe("done\n\nnext");
    detach();
  });

  // スマホの WebGL のマスは、字体の幅より細い。日本語の字と罫線は、字体には1emで描かれるが、画面では2マスと1マスである。
  it("lays each character over the cells the screen draws it in, Japanese and box drawing included", () => {
    const glyphWidth = (text: string) => [...text].reduce((sum, chars) => sum + (/[項目─]/u.test(chars) ? 12 : 6), 0);
    const measured = vi.spyOn(HTMLSpanElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLSpanElement) {
      return { left: 0, top: 0, width: glyphWidth(this.textContent ?? ""), height: 10 } as DOMRect;
    });
    const { overlay, detach, repaint, screen } = harness(["ab 項目 ─"]);
    // 40桁で 200px なので、1マスは 5px である。
    screen.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 10 }) as DOMRect;
    repaint();

    // ASCII の字は層の地の間隔（-1px）のまま、文字として並べる。
    expect(overlay.style.letterSpacing).toBe("-1px");
    const spaced = [...overlay.querySelectorAll("span")].map((span) => [span.textContent, span.style.letterSpacing]);
    expect(spaced).toEqual([["項目", "-2px"], ["─", "-7px"]]);
    expect(overlay.textContent).toBe("ab 項目 ─");
    measured.mockRestore();
    detach();
  });

  // 指が触れた要素には、指を離すまでタッチのイベントが届き続ける。書き直しで外すと、そのあとの指の動きが届かない。
  it("keeps the text a finger touches in place until the finger lifts, then catches up with the screen", () => {
    const lines = ["before"];
    const { overlay, detach, repaint } = harness(lines);
    const touched = overlay.firstChild;
    const finger = { clientX: 5, clientY: 5, target: overlay };
    touch(overlay, "touchstart", { touches: [finger] });

    lines[0] = "after";
    repaint();
    expect(overlay.firstChild).toBe(touched);
    expect(overlay.textContent).toBe("before");

    touch(overlay, "touchend", { changedTouches: [finger] });
    expect(overlay.textContent).toBe("after");
    detach();
  });

  it("does not wait for a finger held outside the terminal, as on the key bar", () => {
    const lines = ["before"];
    const { overlay, detach, repaint } = harness(lines);
    const onKeyBar = { clientX: 5, clientY: 500, target: document.body };
    const onTerminal = { clientX: 5, clientY: 5, target: overlay };
    touch(overlay, "touchstart", { touches: [onKeyBar, onTerminal] });
    touch(overlay, "touchend", { touches: [onKeyBar], changedTouches: [onTerminal] });

    lines[0] = "after";
    repaint();
    expect(overlay.textContent).toBe("after");
    detach();
  });

  // 字体の読み込みが済むと、字体の名前は同じまま字の幅が変わる。
  it("measures the characters again once the fonts have loaded", () => {
    const fonts = new EventTarget();
    Object.defineProperty(document, "fonts", { value: fonts, configurable: true });
    let wideWidth = 12;
    const measured = vi.spyOn(HTMLSpanElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLSpanElement) {
      const width = [...(this.textContent ?? "")].reduce((sum, chars) => sum + (/[項目]/u.test(chars) ? wideWidth : 5), 0);
      return { left: 0, top: 0, width, height: 10 } as DOMRect;
    });
    const { overlay, detach, repaint, screen } = harness(["項目"]);
    screen.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 10 }) as DOMRect;
    repaint();
    expect(overlay.querySelector("span")?.style.letterSpacing).toBe("-2px");

    wideWidth = 9;
    fonts.dispatchEvent(new Event("loadingdone"));

    expect(overlay.querySelector("span")?.style.letterSpacing).toBe("1px");
    measured.mockRestore();
    detach();
    Reflect.deleteProperty(document, "fonts");
  });

  it("leaves the text as it is when the screen is drawn again unchanged, as the cursor blinks", () => {
    const { overlay, detach, repaint } = harness(["same"]);
    const drawn = overlay.firstChild;
    repaint();
    expect(overlay.firstChild).toBe(drawn);
    detach();
  });

  it("freezes while a selection is held in it", () => {
    const lines = ["before"];
    const { overlay, detach, repaint } = harness(lines);
    const range = document.createRange();
    range.selectNodeContents(overlay);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    expect(selectionHeldIn(overlay)).toBe(true);

    lines[0] = "after";
    repaint();
    expect(overlay.textContent).toBe("before");

    selection?.removeAllRanges();
    repaint();
    expect(overlay.textContent).toBe("after");
    detach();
  });

  it("catches up with the screen when a selection ends without a tap, as Android's Back ends it", () => {
    const lines = ["before"];
    const { overlay, detach, repaint } = harness(lines);
    const range = document.createRange();
    range.selectNodeContents(overlay);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    lines[0] = "after";
    repaint();
    expect(overlay.textContent).toBe("before");

    selection?.removeAllRanges();
    document.dispatchEvent(new Event("selectionchange"));

    expect(overlay.textContent).toBe("after");
    detach();
  });

  it("lets go of the selection when the terminal is laid out again", () => {
    const lines = ["before"];
    const { overlay, detach, repaint, screen } = harness(lines);
    const range = document.createRange();
    range.selectNodeContents(overlay);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    expect(selectionHeldIn(overlay)).toBe(true);

    lines[0] = "after";
    screen.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    repaint();

    expect(selectionHeldIn(overlay)).toBe(false);
    expect(overlay.textContent).toBe("after");
    detach();
  });

  it("takes the rows' letter spacing again when it changes without the screen moving", () => {
    const { overlay, detach, repaint, screen } = harness(["text"]);
    const rows = screen.querySelector<HTMLElement>(".xterm-rows")!;
    screen.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    rows.style.letterSpacing = "0.5px";
    repaint();
    expect(overlay.style.letterSpacing).toBe("0.5px");

    // The font loaded and the cells were measured again; the screen kept its place and size.
    rows.style.letterSpacing = "0.25px";
    repaint();
    expect(overlay.style.letterSpacing).toBe("0.25px");
    detach();
  });

  it("leaves a selection it does not hold alone when the terminal is laid out again", () => {
    const { detach, repaint, screen } = harness(["before"]);
    const elsewhere = document.createElement("div");
    elsewhere.textContent = "someone else's text";
    document.body.appendChild(elsewhere);
    const range = document.createRange();
    range.selectNodeContents(elsewhere);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);

    screen.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    repaint();

    expect(document.getSelection()?.toString()).toBe("someone else's text");
    selection?.removeAllRanges();
    elsewhere.remove();
    detach();
  });

  it("swallows the mouse event Chromium sends after a finger", () => {
    const { overlay, detach } = harness(["one"]);
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    overlay.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    detach();
  });

  it("does not focus after a tap that opened a link", () => {
    const onTap = vi.fn(() => true);
    const { overlay, view, detach } = harness(["one"], tapping(onTap));
    touch(overlay, "touchstart", { touches: [{ clientX: 12, clientY: 10 }] });
    touch(overlay, "touchend");
    expect(onTap).toHaveBeenCalledWith({ clientX: 12, clientY: 10 });
    expect(view.focus).not.toHaveBeenCalled();
    detach();
  });

  // 全画面のプログラムが書いている最中は、指を離すまでのあいだにも行が動く。押したのは、指が触れたときの字である。
  it("decides what a tap does from the screen as it was when the finger landed", () => {
    const lines = ["https://example.test/landed"];
    const opened: string[] = [];
    const { overlay, view, detach } = harness(lines, () => {
      const under = lines[0]!;
      return () => {
        opened.push(under);
        return true;
      };
    });
    touch(overlay, "touchstart", { touches: [{ clientX: 12, clientY: 10 }] });
    lines[0] = "the next row of the answer";
    touch(overlay, "touchend");
    expect(opened).toEqual(["https://example.test/landed"]);
    expect(view.focus).not.toHaveBeenCalled();
    detach();
  });

  it("focuses after a tap with no link under it", () => {
    const { overlay, view, detach } = harness(["one"], tapping(() => false));
    touch(overlay, "touchstart", { touches: [{ clientX: 12, clientY: 10 }] });
    touch(overlay, "touchend");
    expect(view.focus).toHaveBeenCalled();
    detach();
  });

  it("neither focuses nor taps where a touch only stopped the scrolling text", () => {
    const onTap = vi.fn(() => false);
    const { overlay, view, detach } = harness(["one"], tapping(onTap), () => true);
    touch(overlay, "touchstart", { touches: [{ clientX: 12, clientY: 10 }] });
    touch(overlay, "touchend");
    expect(onTap).not.toHaveBeenCalled();
    expect(view.focus).not.toHaveBeenCalled();
    detach();
  });

  it("hands the terminal the focus after a tap", () => {
    const { overlay, view, detach } = harness(["one"]);
    const touch = new Event("touchstart", { bubbles: true });
    Object.defineProperty(touch, "touches", { value: [{ clientY: 10 }] });
    overlay.dispatchEvent(touch);
    overlay.dispatchEvent(new Event("touchend", { bubbles: true }));
    expect(view.focus).toHaveBeenCalled();
    detach();
  });

  it.each([
    [40, 10],
    [10, 40],
  ])("does not focus after a finger moves to %i,%i", (clientX, clientY) => {
    const { overlay, view, detach } = harness(["one"]);
    touch(overlay, "touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
    touch(overlay, "touchmove", { touches: [{ clientX, clientY }] });
    touch(overlay, "touchend");
    expect(view.focus).not.toHaveBeenCalled();
    detach();
  });

  it("does not focus after a flick whose moves never reached the page", () => {
    const { overlay, view, detach } = harness(["one"]);
    touch(overlay, "touchstart", { touches: [{ clientX: 10, clientY: 200 }] });
    touch(overlay, "touchend", { changedTouches: [{ clientX: 10, clientY: 20 }] });
    expect(view.focus).not.toHaveBeenCalled();
    detach();
  });

  it("does not focus after pinching or a cancelled gesture", () => {
    const { overlay, view, detach } = harness(["one"]);
    touch(overlay, "touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
    touch(overlay, "touchmove", { touches: [{ clientX: 10, clientY: 10 }, { clientX: 30, clientY: 10 }] });
    touch(overlay, "touchend");
    touch(overlay, "touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
    touch(overlay, "touchcancel");
    touch(overlay, "touchend");
    expect(view.focus).not.toHaveBeenCalled();
    detach();
  });

  it("leaves long presses to native text selection", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1000);
    const { overlay, view, detach } = harness(["one"]);
    try {
      touch(overlay, "touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
      now.mockReturnValue(1600);
      touch(overlay, "touchend");
      expect(view.focus).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
      detach();
    }
  });

  it("dismisses selection without opening the keyboard until a second tap", () => {
    const { overlay, view, detach } = harness(["one"]);
    const range = document.createRange();
    range.selectNodeContents(overlay);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    touch(overlay, "touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
    touch(overlay, "touchend");
    expect(selectionHeldIn(overlay)).toBe(false);
    expect(view.focus).not.toHaveBeenCalled();
    touch(overlay, "touchstart", { touches: [{ clientX: 10, clientY: 10 }] });
    touch(overlay, "touchend");
    expect(view.focus).toHaveBeenCalledOnce();
    detach();
  });

  it("takes the node away again", () => {
    const { container, detach } = harness(["one"]);
    detach();
    expect(container.querySelector(`.${overlayClass}`)).toBeNull();
  });
});

describe("selectionHeldIn", () => {
  it("is false for a collapsed caret", () => {
    const node = document.createElement("div");
    node.textContent = "text";
    document.body.appendChild(node);
    const range = document.createRange();
    range.setStart(node, 0);
    range.collapse(true);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    expect(selectionHeldIn(node)).toBe(false);
    selection?.removeAllRanges();
    node.remove();
  });

  it("is false when the selection lives elsewhere", () => {
    const mine = document.createElement("div");
    const theirs = document.createElement("div");
    theirs.textContent = "not mine";
    document.body.append(mine, theirs);
    const range = document.createRange();
    range.selectNodeContents(theirs);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    expect(selectionHeldIn(mine)).toBe(false);
    selection?.removeAllRanges();
    mine.remove();
    theirs.remove();
  });
});
