import { afterEach, describe, expect, it, vi } from "vitest";
import { overlayClass } from "./selectionOverlay";
import { attachSelectionFitHold } from "./selectionFitHold";

function harness() {
  const container = document.createElement("div");
  const overlay = document.createElement("pre");
  overlay.className = overlayClass;
  overlay.textContent = "selected words";
  container.appendChild(overlay);
  document.body.appendChild(container);
  const fit = vi.fn();
  let proposed = { cols: 40, rows: 20 };
  const hold = attachSelectionFitHold(container, { fit, current: () => ({ cols: 40, rows: 20 }), proposed: () => proposed });
  const select = () => {
    const range = document.createRange();
    range.selectNodeContents(overlay);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
  };
  const letGo = () => {
    document.getSelection()?.removeAllRanges();
    document.dispatchEvent(new Event("selectionchange"));
  };
  return { hold, fit, select, letGo, propose: (cols: number, rows: number) => { proposed = { cols, rows }; }, container };
}

describe("attachSelectionFitHold", () => {
  afterEach(() => {
    document.getSelection()?.removeAllRanges();
    document.body.replaceChildren();
  });

  it("fits at once while nothing is selected", () => {
    const { hold, fit, propose } = harness();
    propose(40, 30);
    hold.fit();
    expect(fit).toHaveBeenCalledTimes(1);
  });

  // 長押しでキーボードが下がると、画面は下へ伸びる。今の行はどれも見えたままである。
  it("waits until the selection ends when the screen only grows taller, then fits", () => {
    const { hold, fit, select, letGo, propose } = harness();
    select();
    propose(40, 30);
    hold.fit();
    expect(fit).not.toHaveBeenCalled();

    letGo();
    expect(fit).toHaveBeenCalledTimes(1);
  });

  it("fits at once, even while text is selected, when the screen loses rows or changes its width", () => {
    const { hold, fit, select, propose } = harness();
    select();
    propose(40, 12);
    hold.fit();
    propose(60, 20);
    hold.fit();
    expect(fit).toHaveBeenCalledTimes(2);
  });

  it("does not fit for a selection change while it was not waiting", () => {
    const { fit, select, letGo } = harness();
    select();
    letGo();
    expect(fit).not.toHaveBeenCalled();
  });
});
