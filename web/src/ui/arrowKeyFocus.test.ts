import { describe, expect, it } from "vitest";
import { arrowKeyFocusIndex } from "./arrowKeyFocus";

describe("arrowKeyFocusIndex", () => {
  it("steps down and up, going round at either end", () => {
    expect(arrowKeyFocusIndex("ArrowDown", 0, 3)).toBe(1);
    expect(arrowKeyFocusIndex("ArrowDown", 2, 3)).toBe(0);
    expect(arrowKeyFocusIndex("ArrowUp", 0, 3)).toBe(2);
    expect(arrowKeyFocusIndex("ArrowUp", 2, 3)).toBe(1);
  });

  it("goes to the first or last item from no item and with Home and End", () => {
    expect(arrowKeyFocusIndex("ArrowDown", -1, 3)).toBe(0);
    expect(arrowKeyFocusIndex("ArrowUp", -1, 3)).toBe(2);
    expect(arrowKeyFocusIndex("Home", 1, 3)).toBe(0);
    expect(arrowKeyFocusIndex("End", 1, 3)).toBe(2);
  });

  it("leaves every other key, and an empty list, alone", () => {
    expect(arrowKeyFocusIndex("Enter", 0, 3)).toBeNull();
    expect(arrowKeyFocusIndex("ArrowDown", -1, 0)).toBeNull();
  });
});
