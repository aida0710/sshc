import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/context";
import { changedNameProblemMessage, nameProblemMessage, typedNameProblemMessage, uniqueNameProblemMessage } from "./nameProblemMessage";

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

  it.each(["workspace", "snippet", "preset", "shortcutPreset", "keyBarPreset", "machine", "palette", "credential"] as const)("双方向制御文字のある名前は、%sに使用できない", (kind) => {
    expect(nameProblemMessage(t, kind, "ops\u202edunlin")).toBe("nameProblem.bidirectionalControl");
  });

  it.each(["preset", "shortcutPreset", "keyBarPreset", "machine"] as const)("長すぎる名前には、上限の文字数を表示する（%s）", (kind) => {
    const describeLimit = ((key, values) => `${key} ${JSON.stringify(values)}`) as Translate;
    expect(nameProblemMessage(describeLimit, kind, "r".repeat(81))).toBe('nameProblem.tooLong {"count":80}');
  });

  it("ゼロ幅接合子でつないだ絵文字は、ワークスペースの名前に使用できる", () => {
    expect(nameProblemMessage(t, "workspace", "\u{1F469}\u200d\u{1F4BB}")).toBe("");
  });
});

describe("changedNameProblemMessage", () => {
  const savedName = "ops\u202edunlin";

  it("保存済みの名前のままなら、双方向制御文字があっても誤りとしない", () => {
    expect(changedNameProblemMessage(t, "snippet", { name: savedName, savedName })).toBe("");
  });

  it("保存済みの名前から変えると、新しい名前を検査する", () => {
    expect(changedNameProblemMessage(t, "snippet", { name: `${savedName} 2`, savedName })).toBe("nameProblem.bidirectionalControl");
    expect(changedNameProblemMessage(t, "snippet", { name: "", savedName })).toBe("nameProblem.empty");
    expect(changedNameProblemMessage(t, "snippet", { name: "dunlin", savedName })).toBe("");
  });

  it("新しい項目の名前は検査する", () => {
    expect(changedNameProblemMessage(t, "snippet", { name: "ops\u202edunlin", savedName: undefined })).toBe("nameProblem.bidirectionalControl");
  });
});

describe("uniqueNameProblemMessage", () => {
  const takenNames = ["Pelican"];

  it.each([
    { kind: "workspace", message: "nameProblem.workspaceTaken" },
    { kind: "preset", message: "nameProblem.presetTaken" },
    { kind: "shortcutPreset", message: "nameProblem.shortcutPresetTaken" },
    { kind: "keyBarPreset", message: "nameProblem.keyBarPresetTaken" },
    { kind: "palette", message: "nameProblem.paletteTaken" },
  ] as const)("ほかと同じ名前は、何と重複しているかを伝えて断る（$kind）", ({ kind, message }) => {
    expect(uniqueNameProblemMessage(t, kind, { name: "pelican", savedName: undefined, takenNames })).toBe(message);
    expect(uniqueNameProblemMessage(t, kind, { name: "pelican", savedName: "dunlin", takenNames })).toBe(message);
    expect(uniqueNameProblemMessage(t, kind, { name: "dunlin", savedName: undefined, takenNames })).toBe("");
  });

  it("保存済みの名前のままなら、ほかと同じ名前でも誤りとしない", () => {
    expect(uniqueNameProblemMessage(t, "preset", { name: "Pelican", savedName: "Pelican", takenNames })).toBe("");
  });

  it("重複のほかの理由があれば、それを先に伝える", () => {
    expect(uniqueNameProblemMessage(t, "preset", { name: "", savedName: "dunlin", takenNames })).toBe("nameProblem.empty");
    const reordered = "ops\u202edunlin";
    expect(uniqueNameProblemMessage(t, "preset", { name: reordered, savedName: undefined, takenNames: [reordered] })).toBe("nameProblem.bidirectionalControl");
  });
});

describe("typedNameProblemMessage", () => {
  it("まだ入力していない名前は誤りとせず、入力した名前の誤りだけを返す", () => {
    expect(typedNameProblemMessage(t, "credential", "")).toBe("");
    expect(typedNameProblemMessage(t, "credential", "mirage\u202e")).toBe("nameProblem.bidirectionalControl");
    expect(typedNameProblemMessage(t, "credential", "mirage")).toBe("");
  });
});
