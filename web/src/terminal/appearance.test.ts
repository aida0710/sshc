import { describe, expect, it } from "vitest";
import { chooseAppearance, resolveAppearance } from "./appearance";

describe("resolveAppearance", () => {
  it("lets the connection win over the overall choice", () => {
    expect(resolveAppearance({ palette: "nord" }, { palette: "dracula" }).palette).toBe("nord");
  });

  it("falls back to the overall choice", () => {
    expect(resolveAppearance({}, { palette: "dracula" }).palette).toBe("dracula");
    expect(resolveAppearance(undefined, { palette: "dracula" }).palette).toBe("dracula");
  });

  it("keeps the overall font when the connection only chose a palette", () => {
    const resolved = resolveAppearance({ palette: "nord" }, { palette: "dracula", font: "jetbrains-mono" });
    expect(resolved).toEqual({ palette: "nord", lightPalette: "", font: "jetbrains-mono", fontFamily: "", background: "", backgroundFromConnection: false, tint: undefined, backgroundColor: "" });
  });

  it("reads an empty choice as no choice, not as a reset of everything", () => {
    expect(resolveAppearance({ palette: "" }, { palette: "dracula" }).palette).toBe("dracula");
  });

  it("chooses nothing when nobody chose", () => {
    expect(resolveAppearance(undefined, undefined)).toEqual({
      palette: "",
      lightPalette: "",
      font: "",
      fontFamily: "",
      background: "",
      backgroundFromConnection: false,
      tint: undefined,
      backgroundColor: "",
    });
  });

  it("says whether the connection or the overall choice picked the background image", () => {
    expect(resolveAppearance({ background: "harbor.png" }, { background: "dunes.png" }).backgroundFromConnection).toBe(true);
    expect(resolveAppearance({ palette: "nord" }, { background: "dunes.png" }).backgroundFromConnection).toBe(false);
  });
});

describe("背景色", () => {
  it("接続が選んだ色を、全体の色より先に使う", () => {
    expect(resolveAppearance({ backgroundColor: "#102030" }, { backgroundColor: "#405060" }).backgroundColor).toBe("#102030");
  });

  it("接続が選んでいなければ、全体の色を使う", () => {
    expect(resolveAppearance({ palette: "nord" }, { backgroundColor: "#405060" }).backgroundColor).toBe("#405060");
  });
});

describe("かぶせる濃さ", () => {
  it("keeps a zero the connection actually chose", () => {
    expect(resolveAppearance({ backgroundTint: 0 }, { backgroundTint: 80 }).tint).toBe(0);
  });

  it("falls back only when the connection chose nothing", () => {
    expect(resolveAppearance({}, { backgroundTint: 80 }).tint).toBe(80);
    expect(resolveAppearance(undefined, undefined).tint).toBeUndefined();
  });
});

const identity = { path: "config", alias: "prod" };

describe("chooseAppearance", () => {
  it("changes one choice and leaves the other alone", () => {
    const next = chooseAppearance({ identity, appearance: { font: "jetbrains-mono" } }, { palette: "nord" });
    expect(next.appearance).toEqual({ font: "jetbrains-mono", palette: "nord" });
  });

  it("adds the section when there was none", () => {
    expect(chooseAppearance({ identity }, { palette: "nord" }).appearance).toEqual({ palette: "nord" });
  });

  it("drops the section once nothing is chosen any more", () => {
    const next = chooseAppearance({ identity, appearance: { palette: "nord" } }, { palette: "" });
    expect("appearance" in next).toBe(false);
  });

  it("keeps the section while something else is still chosen", () => {
    const next = chooseAppearance(
      { identity, appearance: { palette: "nord", font: "jetbrains-mono" } },
      { palette: "" },
    );
    expect(next.appearance).toEqual({ font: "jetbrains-mono" });
  });

  it("carries every other field of the metadata untouched", () => {
    const next = chooseAppearance({ identity, colour: "#123456", tags: ["a"] }, { palette: "nord" });
    expect(next).toEqual({ identity, colour: "#123456", tags: ["a"], appearance: { palette: "nord" } });
  });
});

describe("配色とライト用の配色、フォントと名前で書いた並び", () => {
  it("接続が配色を選んでいれば、プリセットのライト用の配色を足さない", () => {
    const resolved = resolveAppearance({ palette: "nord" }, { palette: "dracula", lightPalette: "github-light" });
    expect(resolved).toMatchObject({ palette: "nord", lightPalette: "" });
  });

  it("接続が名前でフォントを書いていれば、プリセットの用意したフォントを使わない", () => {
    const resolved = resolveAppearance({ fontFamily: "Consolas" }, { font: "jetbrains-mono" });
    expect(resolved).toMatchObject({ font: "", fontFamily: "Consolas" });
  });

  it("接続が選んでいなければ、プリセットの組をそのまま使う", () => {
    const resolved = resolveAppearance({ background: "harbor.png" }, { palette: "dracula", lightPalette: "github-light", fontFamily: "Consolas" });
    expect(resolved).toMatchObject({ palette: "dracula", lightPalette: "github-light", font: "", fontFamily: "Consolas" });
  });
});
