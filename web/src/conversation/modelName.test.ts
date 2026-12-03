import { describe, expect, it } from "vitest";
import { modelName } from "./modelName";

describe("modelName", () => {
  it("Claude のモデルの識別子を、名前とバージョンにする", () => {
    expect(modelName("claude-fable-5-2")).toBe("Fable 5.2");
    expect(modelName("claude-opus-5-5-20270101")).toBe("Opus 5.5");
    expect(modelName("claude-sonnet-5-5[1m]")).toBe("Sonnet 5.5");
  });

  it("知らない形の識別子は、そのまま出す", () => {
    expect(modelName("gateway/custom-model")).toBe("gateway/custom-model");
  });
});
