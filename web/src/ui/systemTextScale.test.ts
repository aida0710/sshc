import { afterEach, describe, expect, it, vi } from "vitest";
import { publishSystemTextScale } from "./systemTextScale";

afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute("style");
});

describe("publishSystemTextScale", () => {
  it("字が拡大されないブラウザでは、拡大率は 1 になる", () => {
    publishSystemTextScale(document);

    expect(document.documentElement.style.getPropertyValue("--system-text-scale")).toBe("1");
    expect(document.body.childElementCount).toBe(0);
  });

  it("WebView が字を2倍に描くと、拡大率は 2 になる", () => {
    const computedStyle = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((element) => {
      const style = computedStyle(element);
      return { ...style, fontSize: `${Number.parseFloat(style.fontSize) * 2}px` };
    });
    publishSystemTextScale(document);

    expect(document.documentElement.style.getPropertyValue("--system-text-scale")).toBe("2");
  });
});
