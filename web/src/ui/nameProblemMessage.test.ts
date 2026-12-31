import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/context";
import { nameProblemMessage } from "./nameProblemMessage";

const t = ((key) => key) as Translate;

describe("nameProblemMessage", () => {
  // 上限はバイトで数えるので、日本語の30字は上限の字数より短くても、バイト数では上限を超える。
  it("使用できない文字の名前は、バイト数が上限を超えていても、使用できる文字を表示する", () => {
    const japaneseName = "踏".repeat(30);
    expect(nameProblemMessage(t, "connection", japaneseName)).toBe("nameProblem.characters");
    expect(nameProblemMessage(t, "group", japaneseName)).toBe("nameProblem.characters");
  });

  it("OpenSSHかsshcが使用する名前は、グループにだけ断り、接続名には使用できる", () => {
    expect(nameProblemMessage(t, "group", "config")).toBe("nameProblem.reserved");
    expect(nameProblemMessage(t, "connection", "config")).toBe("");
  });
});
