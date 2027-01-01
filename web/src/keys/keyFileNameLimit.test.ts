import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { Translate } from "../i18n/context";
import { interpolate } from "../i18n/interpolate";
import { en, ja } from "../i18n/messages";
import { refusedKeyCreationFields } from "./keyCreationProblems";
import { keyRefusalText, relocationRefusalMessages } from "./keyRefusals";

// 今の上限と違う値にして、文の上限が規則の定数から来ることを確かめられるようにする。
vi.mock("../rules/generated", async (importOriginal) => ({
  ...await importOriginal<typeof import("../rules/generated")>(),
  maxKeyFileNameBytes: 40,
}));

const refusal = new ApiError("invalid_request", 400, { code: "invalid_request", message: "request rejected", field: "fileName" });

describe.each([
  { language: "英語", catalogue: en, limit: "up to 40 letters" },
  { language: "日本語", catalogue: ja, limit: "40文字以内" },
])("sshcエンジンが鍵のファイル名を断ったときの$languageの文", ({ catalogue, limit }) => {
  const t: Translate = (key, values) => interpolate(catalogue[key], values);

  it("鍵を作るときは、規則で決めた文字数の上限を欄に表示する", () => {
    expect(refusedKeyCreationFields(t, refusal, { hardware: false })?.fileName).toContain(limit);
  });

  it("名前を変更するときは、規則で決めた文字数の上限を表示する", () => {
    const text = keyRefusalText(t, refusal, { failedMessage: "keys.relocateFailed", reasons: relocationRefusalMessages });
    expect(text).toContain(limit);
  });
});
