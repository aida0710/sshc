import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { EdgeGlow } from "./EdgeGlow";

describe("EdgeGlow", () => {
  it("光は見た目だけなので、読み上げに出さない", () => {
    const { container } = render(<EdgeGlow radius={14} play="travel" />);

    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("枠線の真ん中をなぞるので、角丸は親より 0.5px 小さい", () => {
    const { container } = render(<EdgeGlow radius={22} play="once" />);

    const radii = new Set([...container.querySelectorAll("rect")].map((rect) => rect.getAttribute("rx")));
    expect([...radii]).toEqual(["21.5"]);
  });

  it("回り続ける光は、毎コマ描き直す線を置かず、縁の色づきの線だけを残す", () => {
    const { container } = render(<EdgeGlow radius={14} play="travel" />);

    expect(container.querySelectorAll(".sshc-edge-glow-light")).toHaveLength(0);
    expect(container.querySelectorAll("rect")).toHaveLength(1);
  });

  it("回り続けるか、1周で消えるかを、置く側が決められる", () => {
    const { container, rerender } = render(<EdgeGlow radius={14} play="travel" />);
    expect(container.firstElementChild).toHaveAttribute("data-play", "travel");

    rerender(<EdgeGlow radius={14} play="once" />);
    expect(container.firstElementChild).toHaveAttribute("data-play", "once");
  });
});
