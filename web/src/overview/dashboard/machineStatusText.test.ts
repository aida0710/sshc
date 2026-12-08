import { describe, expect, it } from "vitest";
import { operatingSystemName } from "./machineStatusText";

describe("machine status text", () => {
  it("names the operating systems as their makers do, and keeps a name it does not know", () => {
    expect(operatingSystemName("darwin")).toBe("macOS");
    expect(operatingSystemName("openbsd")).toBe("OpenBSD");
    expect(operatingSystemName("plan9")).toBe("plan9");
  });
});
