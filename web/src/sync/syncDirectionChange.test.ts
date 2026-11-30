import { describe, expect, it } from "vitest";
import { directionChange } from "./syncDirectionChange";

describe("directionChange", () => {
  it("says a receive-only machine starts sending when it moves to either sending direction", () => {
    expect(directionChange("pull", "both")).toBe("startsSending");
    expect(directionChange("pull", "push")).toBe("startsSending");
  });

  it("says a sending machine stops sending when it becomes receive-only", () => {
    expect(directionChange("both", "pull")).toBe("stopsSending");
    expect(directionChange("push", "pull")).toBe("stopsSending");
  });

  it("says nothing about sending changes between the two sending directions", () => {
    expect(directionChange("both", "push")).toBe("keepsSending");
    expect(directionChange("push", "both")).toBe("keepsSending");
    expect(directionChange("pull", "pull")).toBe("unchanged");
  });
});
