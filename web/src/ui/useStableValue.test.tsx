import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useStableValue } from "./useStableValue";

describe("useStableValue", () => {
  it("中身が同じ新しいオブジェクトを受け取ると、前のオブジェクトを返す", () => {
    const first = { style: "bar", width: 2 };
    const { result, rerender } = renderHook(({ value }) => useStableValue(value), { initialProps: { value: first } });

    rerender({ value: { style: "bar", width: 2 } });

    expect(result.current).toBe(first);
  });

  it("中身が変わると、新しいオブジェクトを返す", () => {
    const { result, rerender } = renderHook(({ value }) => useStableValue(value), { initialProps: { value: { style: "bar", width: 2 } } });
    const changed = { style: "bar", width: 3 };

    rerender({ value: changed });

    expect(result.current).toBe(changed);
  });
});
