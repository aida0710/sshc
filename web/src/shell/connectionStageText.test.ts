import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/context";
import { ja } from "../i18n/messages";
import { connectionStageText, type ConnectionProgress } from "./connectionStageText";

const t: Translate = (key, values) => ja[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ""));

const checkingKey: ConnectionProgress = { phase: "host_key", alias: "mirage", hostName: "192.0.2.10", user: "deploy", hop: 1, hops: 1 };

describe("connectionStageText", () => {
  it("踏み台が無ければ、何段目かを言わない", () => {
    expect(connectionStageText(t, checkingKey)).toBe("mirageのホスト鍵を確認中");
    expect(connectionStageText(t, { ...checkingKey, phase: "opening_session" })).toBe("セッションを開始中");
  });

  it("踏み台があれば、何段目かを言う", () => {
    expect(connectionStageText(t, { ...checkingKey, alias: "pelican", hops: 2 })).toBe("pelicanのホスト鍵を確認中 · 1/2");
  });

  it("すぐ上に出ている名前は、くり返さない", () => {
    expect(connectionStageText(t, checkingKey, "mirage")).toBe("ホスト鍵を確認中");
    // 踏み台の名前は上に出ていないので言う。
    expect(connectionStageText(t, { ...checkingKey, alias: "pelican", hops: 2 }, "mirage")).toBe("pelicanのホスト鍵を確認中 · 1/2");
  });
});
