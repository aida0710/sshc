import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  finishReadingRemoteSessionIndicator,
  keepRemoteSessionIndicator,
  resetRemoteSessionIndicatorForTests,
  useRemoteSessionIndicator,
} from "./remoteSessionIndicator";

afterEach(resetRemoteSessionIndicatorForTests);

describe("useRemoteSessionIndicator", () => {
  it("shows nothing until the list of remote sessions is read", () => {
    expect(renderHook(useRemoteSessionIndicator).result.current).toBeNull();
  });

  it("shows the frame when the list holds no choice, or could not be read", () => {
    const { result, rerender } = renderHook(useRemoteSessionIndicator);
    finishReadingRemoteSessionIndicator();
    rerender();
    expect(result.current).toBe("frame");

    keepRemoteSessionIndicator({ engines: [] });
    rerender();
    expect(result.current).toBe("frame");
  });

  it("follows the choice the list holds", () => {
    const { result, rerender } = renderHook(useRemoteSessionIndicator);
    keepRemoteSessionIndicator({ engines: [], indicator: "none" });
    rerender();
    expect(result.current).toBe("none");
  });
});
