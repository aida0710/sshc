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
    expect(nameProblemMessage(t, "keyFile", japaneseName)).toBe("nameProblem.characters");
  });

  it("OpenSSHかsshcが使用する名前は、グループと鍵にだけ断り、接続名には使用できる", () => {
    expect(nameProblemMessage(t, "group", "config")).toBe("nameProblem.reserved");
    expect(nameProblemMessage(t, "keyFile", "config")).toBe("nameProblem.reservedKeyFile");
    expect(nameProblemMessage(t, "connection", "config")).toBe("");
  });

  it("SFTPのAPIの固定のルートの名前は、接続名にだけ断り、表記の違う名前とグループには使用できる", () => {
    expect(nameProblemMessage(t, "connection", "media")).toBe("nameProblem.reservedConnection");
    expect(nameProblemMessage(t, "connection", "local")).toBe("nameProblem.reservedConnection");
    expect(nameProblemMessage(t, "connection", "Media")).toBe("");
    expect(nameProblemMessage(t, "connection", "localhost")).toBe("");
    expect(nameProblemMessage(t, "group", "media")).toBe("");
  });

  it("公開鍵の名前は、鍵にだけ断り、グループには使用できる", () => {
    expect(nameProblemMessage(t, "keyFile", "id_work.pub")).toBe("nameProblem.publicKeyExtension");
    expect(nameProblemMessage(t, "group", "id_work.pub")).toBe("");
  });

  it("双方向制御文字のある名前は、ワークスペースに使用できない", () => {
    expect(nameProblemMessage(t, "workspace", "ops\u202edunlin")).toBe("nameProblem.bidirectionalControl");
  });

  it("ゼロ幅接合子でつないだ絵文字は、ワークスペースの名前に使用できる", () => {
    expect(nameProblemMessage(t, "workspace", "\u{1F469}\u200d\u{1F4BB}")).toBe("");
  });
});
