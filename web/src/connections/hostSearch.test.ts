import { describe, expect, it } from "vitest";
import { hostMatchesQuery, normalizeHostQuery, type HostSearchFields } from "./hostSearch";

const matches = (host: HostSearchFields, typed: string) => hostMatchesQuery(host, normalizeHostQuery(typed));

describe("hostMatchesQuery", () => {
  it("行に表示しているアドレスを、一部だけでも全体でも入力すると見つかる", () => {
    const pelican = { alias: "pelican", hostName: "203.0.113.10", user: "ops", port: "2222" };
    for (const typed of ["2222", "203.0.113.10:2222", "ops@203.0.113.10", "OPS@203.0.113.10:2222"]) {
      expect(matches(pelican, typed), typed).toBe(true);
    }
    expect(matches(pelican, "203.0.113.10:22222")).toBe(false);
  });

  it("行に表示しない既定のポートを入力しても見つからない", () => {
    const dunlin = { alias: "dunlin", hostName: "203.0.113.10", user: "ops", port: "22" };
    expect(matches(dunlin, "ops@203.0.113.10")).toBe(true);
    expect(matches(dunlin, "22")).toBe(false);
    expect(matches(dunlin, "203.0.113.10:22")).toBe(false);
  });

  it("IPv6のアドレスは、角かっこを付けても付けなくても見つかる", () => {
    const mirage = { alias: "mirage", hostName: "2001:db8::1", user: "ops", port: "2200" };
    expect(matches(mirage, "[2001:db8::1]:2200")).toBe(true);
    expect(matches(mirage, "2001:db8::1")).toBe(true);
  });
});
