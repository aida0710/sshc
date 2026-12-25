import { render, screen } from "@testing-library/react";
import { useContext } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { touchFirstQuery } from "../terminal/touchMode";
import { SwipeAwayContext } from "../ui/swipeAwayContext";
import { mobileViewportQuery } from "../ui/useMediaQuery";
import { NoticeSwipeProvider } from "./NoticeSwipeProvider";

const matchMediaBefore = window.matchMedia;
afterEach(() => {
  window.matchMedia = matchMediaBefore;
});

function showScreen(matched: readonly string[]) {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: matched.includes(query),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  render(<NoticeSwipeProvider><Answer /></NoticeSwipeProvider>);
}

function Answer() {
  return <p>{useContext(SwipeAwayContext) ? "swipes" : "does not swipe"}</p>;
}

describe("知らせを指で払えるか", () => {
  it.each([
    ["スマホの組み方で、タッチで操作する画面では払える", [mobileViewportQuery, touchFirstQuery], "swipes"],
    ["スマホの組み方でも、マウスで操作する画面では払えない", [mobileViewportQuery], "does not swipe"],
    ["PCの組み方の大きなタブレットでは払えない", [touchFirstQuery], "does not swipe"],
  ])("%s", (_, matched, answer) => {
    showScreen(matched);
    expect(screen.getByText(answer)).toBeInTheDocument();
  });
});
