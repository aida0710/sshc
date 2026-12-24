import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRef } from "react";
import { useComposerHeight } from "./useComposerHeight";

// 描いた大きさの無い jsdom で、欄の幅と、文の高さを決める。幅 0 は、画面のどこかで隠れている欄である。
let fieldWidth = 0;
let contentHeight = 0;
let widthChanged = () => {};

beforeEach(() => {
  vi.spyOn(HTMLTextAreaElement.prototype, "clientWidth", "get").mockImplementation(() => fieldWidth);
  vi.spyOn(HTMLTextAreaElement.prototype, "scrollHeight", "get").mockImplementation(() => fieldWidth === 0 ? 0 : contentHeight);
  vi.stubGlobal("ResizeObserver", class {
    constructor(notify: () => void) { widthChanged = notify; }
    observe() {}
    disconnect() {}
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Field({ text }: { text: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  useComposerHeight({ field, text, shown: true });
  return <textarea ref={field} aria-label="欄" readOnly value="" placeholder={text} />;
}

describe("useComposerHeight", () => {
  it("隠れているあいだに組み立てた欄は、見えたときに文の高さになる", () => {
    fieldWidth = 0;
    contentHeight = 116;
    render(<Field text="送信するテキストを入力" />);
    expect(screen.getByLabelText("欄").style.height).toBe("");

    fieldWidth = 300;
    act(widthChanged);
    expect(screen.getByLabelText("欄").style.height).toBe("116px");
  });

  it("欄の幅が変わると、折り返しの変わった文の高さになる", () => {
    fieldWidth = 700;
    contentHeight = 44;
    render(<Field text="送信するテキストを入力" />);
    expect(screen.getByLabelText("欄").style.height).toBe("44px");

    fieldWidth = 300;
    contentHeight = 116;
    act(widthChanged);
    expect(screen.getByLabelText("欄").style.height).toBe("116px");
  });

  it("空の欄に出す案内が変わると、その案内の高さになる", () => {
    fieldWidth = 300;
    contentHeight = 44;
    const { rerender } = render(<Field text="送信するテキストを入力" />);

    contentHeight = 116;
    rerender(<Field text="送信すると、接続し直してから送ります" />);
    expect(screen.getByLabelText("欄").style.height).toBe("116px");
  });
});
