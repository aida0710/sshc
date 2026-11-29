import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useChangeCount } from "./useChangeCount";

describe("useChangeCount", () => {
  it("counts the times the value changed, not the times it was drawn", () => {
    const { result, rerender } = renderHook(({ value }: { value: string | null }) => useChangeCount(value), { initialProps: { value: null as string | null } });
    expect(result.current).toBe(0);
    rerender({ value: null });
    expect(result.current).toBe(0);
    rerender({ value: "r100" });
    expect(result.current).toBe(1);
    rerender({ value: "r100" });
    expect(result.current).toBe(1);
    rerender({ value: null });
    expect(result.current).toBe(2);
  });
});
