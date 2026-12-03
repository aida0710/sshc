import { describe, expect, it } from "vitest";
import { inspectTerminalPaste, removeFinalTerminalLineBreak } from "./pasteGuard";

describe("terminal paste guard", () => {
  it("allows ordinary one-line text without retaining it in the inspection result", () => {
    const inspection = inspectTerminalPaste("printf 'safe'");

    expect(inspection).toMatchObject({
      requiresConfirmation: false,
      risks: [],
      lineCount: 1,
      endsWithLineBreak: false,
      preview: "printf 'safe'",
      previewTruncated: false,
    });
    expect(inspection).not.toHaveProperty("text");
  });

  it.each([
    ["one\ntwo", 2, false],
    ["one\r\ntwo", 2, false],
    ["one\rtwo", 2, false],
    ["one\n", 2, true],
  ])("requires confirmation for line endings in %j", (text, lineCount, endsWithLineBreak) => {
    expect(inspectTerminalPaste(text)).toMatchObject({
      requiresConfirmation: true,
      risks: ["line-break"],
      lineCount,
      endsWithLineBreak,
    });
  });

  it("counts mixed CRLF, bare CR, and LF as three logical separators", () => {
    expect(inspectTerminalPaste("one\r\ntwo\rthree\nfour").lineCount).toBe(4);
  });

  it("requires confirmation for executable terminal control characters", () => {
    expect(inspectTerminalPaste("hello\u001b[31m\u0000\u007f")).toMatchObject({
      requiresConfirmation: true,
      risks: ["control-character"],
      lineCount: 1,
      endsWithLineBreak: false,
      preview: "hello\\x1b[31m\\x00\\x7f",
    });
  });

  it("requires confirmation for C1 controls written as UTF-8 and shows them in the preview", () => {
    // xterm.js reads U+009B as the start of a CSI.
    expect(inspectTerminalPaste("ls\u009b31m\u0085")).toMatchObject({
      requiresConfirmation: true,
      risks: ["control-character"],
      preview: "ls\\x9b31m\\x85",
    });
    expect(inspectTerminalPaste("café\u00a0ok").requiresConfirmation).toBe(false);
  });

  it("双方向制御文字を含む貼り付けは確認を求め、見本ではその文字を\\u{…}の形で見せる", () => {
    expect(inspectTerminalPaste("echo mirage \u2067; echo pelican #\u2069")).toMatchObject({
      requiresConfirmation: true,
      risks: ["bidirectional-control"],
      preview: "echo mirage \\u{2067}; echo pelican #\\u{2069}",
    });
    expect(inspectTerminalPaste("ls \u202edunlin").risks).toEqual(["bidirectional-control"]);
  });

  it("幅の無い書式文字は確認を求めないが、見本では見える形にする", () => {
    expect(inspectTerminalPaste("r100\u200b.log")).toMatchObject({
      requiresConfirmation: false,
      preview: "r100\\u{200b}.log",
    });
  });

  it("makes line endings, tabs, and literal backslashes unambiguous in the preview", () => {
    expect(inspectTerminalPaste("one\\path\t\r\ntwo\rthree").preview).toBe(
      "one\\\\path\\t\\r\\n\ntwo\\rthree",
    );
  });

  it("bounds the preview by Unicode characters without splitting a surrogate pair", () => {
    expect(inspectTerminalPaste("😀secret", 1)).toMatchObject({
      preview: "😀",
      previewTruncated: true,
    });
    expect(inspectTerminalPaste("😀", 1).previewTruncated).toBe(false);
  });

  it("rejects invalid preview limits", () => {
    expect(() => inspectTerminalPaste("text", -1)).toThrow(RangeError);
    expect(() => inspectTerminalPaste("text", 1.5)).toThrow(RangeError);
  });

  it("reports an empty value as zero lines", () => {
    expect(inspectTerminalPaste("")).toMatchObject({
      requiresConfirmation: false,
      lineCount: 0,
      preview: "",
    });
  });

  it.each([
    ["one\r\ntwo\r\n", "one\r\ntwo"],
    ["one\ntwo\n", "one\ntwo"],
    ["one\rtwo\r", "one\rtwo"],
    ["one\n\n", "one\n"],
    ["one", "one"],
    ["", ""],
  ])("removes exactly one final terminal line ending from %j", (text, expected) => {
    expect(removeFinalTerminalLineBreak(text)).toBe(expected);
  });
});
