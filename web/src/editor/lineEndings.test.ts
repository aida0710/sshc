import { describe, expect, it } from "vitest";
import { keepLineEndings } from "./lineEndings";

describe("keepLineEndings", () => {
  it("1行の中を変えると、どの行の改行コードも元のまま残る", () => {
    expect(keepLineEndings("Host r100\n\tUser aida\r\n\tPort 22\n", "Host r100\n\tUser deploy\n\tPort 22\n"))
      .toBe("Host r100\n\tUser deploy\r\n\tPort 22\n");
  });

  it("末尾に行を足すと、前の行の改行コードは残り、足した行は多いほうの改行コードになる", () => {
    expect(keepLineEndings("Host r100\n\tUser aida\r\n\tPort 22\n", "Host r100\n\tUser aida\n\tPort 22\n# x\n"))
      .toBe("Host r100\n\tUser aida\r\n\tPort 22\n# x\n");
    expect(keepLineEndings("a\r\nb\r\nc\n", "a\r\nb\r\nc\r\nd\r\n")).toBe("a\r\nb\r\nc\nd\r\n");
  });

  it("途中に行を足しても消しても、前後の行の改行コードは残る", () => {
    expect(keepLineEndings("a\r\nb\nc\r\nd\n", "a\nnew\nb\nc\nd\n")).toBe("a\r\nnew\nb\nc\r\nd\n");
    expect(keepLineEndings("a\r\nb\nc\r\nd\n", "a\nc\nd\n")).toBe("a\r\nc\r\nd\n");
  });

  it("CRだけの改行も元に戻す", () => {
    expect(keepLineEndings("a\rb\nc\n", "a\nb\nc\nd\n")).toBe("a\rb\nc\nd\n");
  });

  it("CRLFだけの文をLFに直して返す入力欄で行を足すと、足した行もCRLFになる", () => {
    expect(keepLineEndings("a\r\nb\r\n", "a\nb\nc\n")).toBe("a\r\nb\r\nc\r\n");
  });

  it("末尾に改行が無い文へ行を足すと、元の最後の行にも改行が付く", () => {
    expect(keepLineEndings("a\r\nb", "a\nb\nc")).toBe("a\r\nb\r\nc");
  });

  it("改行が無い文へ行を足すと、入力欄の改行コードのまま残る", () => {
    expect(keepLineEndings("", "a\nb\n")).toBe("a\nb\n");
  });

  it("全部を消すと空になる", () => {
    expect(keepLineEndings("a\r\nb\n", "")).toBe("");
  });
});
