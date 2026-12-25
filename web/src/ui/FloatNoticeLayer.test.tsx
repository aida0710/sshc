import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FloatNotice } from "./FloatNotice";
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
        <FloatNoticeLayer><FloatNotice visibleMs={null} onDismiss={() => {}}>Closed pelican</FloatNotice></FloatNoticeLayer>
        <FloatNoticeLayer><FloatNotice visibleMs={null} onDismiss={() => {}}>Forwarded mirage</FloatNotice></FloatNoticeLayer>
      </ToastProvider>,
    );

    const closed = screen.getByText("Closed pelican");
    const forwarded = screen.getByText("Forwarded mirage");
    expect(closed.closest("[data-placement]")).toHaveAttribute("data-placement", "top");
    expect(closed.closest("[role=status]")).not.toBeNull();
    expect(closed.closest("[role=status]")).toBe(forwarded.closest("[role=status]"));
  });
});
