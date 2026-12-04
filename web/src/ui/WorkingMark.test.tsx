import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { WorkingMark } from "./WorkingMark";

describe("WorkingMark", () => {
  it("印は見た目だけなので、読み上げに出さない", () => {
    const { container } = render(<WorkingMark />);

    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("置く場所が大きさを決められる", () => {
    const { container } = render(<WorkingMark className="size-5" />);

    expect(container.firstElementChild).toHaveClass("size-5");
  });
});
