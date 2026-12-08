import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FloatNoticeLayer } from "./FloatNoticeLayer";
import { ToastProvider } from "./ToastProvider";
import { mobileViewportQuery } from "./useMediaQuery";

const matchMediaBefore = window.matchMedia;
afterEach(() => {
  window.matchMedia = matchMediaBefore;
});

function showPhoneLayout() {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === mobileViewportQuery,
    media: query,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

describe("FloatNoticeLayer", () => {
  it("スマホでは、2つの知らせを上のバーの下の1つの場所に積み、重ねない", () => {
    showPhoneLayout();
    render(
      <ToastProvider>
        <FloatNoticeLayer notice={(placement) => <p data-placement={placement}>Closed pelican</p>} />
        <FloatNoticeLayer notice={(placement) => <p data-placement={placement}>Forwarded mirage</p>} />
      </ToastProvider>,
    );

    const closed = screen.getByText("Closed pelican");
    const forwarded = screen.getByText("Forwarded mirage");
    expect(closed).toHaveAttribute("data-placement", "top");
    expect(closed.closest("[role=status]")).not.toBeNull();
    expect(closed.closest("[role=status]")).toBe(forwarded.closest("[role=status]"));
  });
});
