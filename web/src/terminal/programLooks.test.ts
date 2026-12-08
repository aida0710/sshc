import { describe, expect, it } from "vitest";
import { programLabel, programLook } from "./programLooks";

describe("programLook", () => {
  it("バージョンの付いた名前は、付かない名前と同じ印になる", () => {
    expect(programLook("python3.12")).toEqual(programLook("python"));
    expect(programLook("pip3")).toEqual(programLook("pip"));
  });

  it("ロゴの無いエージェントは頭文字、知らないプログラムはターミナルの印になる", () => {
    expect(programLook("claude").mark).toEqual({ letter: "C" });
    expect(programLook("yt-dlp").mark).toEqual({ icon: "terminal" });
    expect("logo" in programLook("git").mark).toBe(true);
  });

  it("製品の名前で呼ぶプログラムだけ、名前を書き換える", () => {
    expect(programLabel("claude")).toBe("Claude Code");
    expect(programLabel("nvim")).toBe("Neovim");
    expect(programLabel("yt-dlp")).toBe("yt-dlp");
  });
});
