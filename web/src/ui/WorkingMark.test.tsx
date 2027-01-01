import { render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ModalShell } from "./ModalShell";
import { WorkingMark } from "./WorkingMark";

// turnWhileShown は、印の回る動きを1つ用意する。jsdom は getAnimations を持たない。ブラウザと同じに、隠れた枠の中の
// 要素には、動きが無いと答える。
function turnWhileShown(): { startTime: number } {
  const turn = { startTime: 250 };
  Object.defineProperty(Element.prototype, "getAnimations", {
    configurable: true,
    value(this: Element) { return this.closest('[style*="display: none"]') === null ? [turn] : []; },
  });
  return turn;
}

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "getAnimations");
});

describe("WorkingMark", () => {
  it("印は見た目だけなので、読み上げに出さない", () => {
    const { container } = render(<WorkingMark />);

    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("置く場所が大きさを決められる", () => {
    const { container } = render(<WorkingMark className="size-5" />);

    expect(container.firstElementChild).toHaveClass("size-5");
  });

  it("開いたばかりのダイアログの中でも、ほかの印と同じ時刻から回る", () => {
    const turn = turnWhileShown();
    render(
      <ModalShell labelledBy="logs-heading" onDismiss={() => undefined}>
        <h2 id="logs-heading">Logs</h2>
        <WorkingMark />
      </ModalShell>,
    );

    expect(turn.startTime).toBe(0);
  });
});
