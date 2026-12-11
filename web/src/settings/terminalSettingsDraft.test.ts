import { describe, expect, it } from "vitest";
import { backgroundNameChanged, draftOf, settingsOf, unusableNumbers } from "./terminalSettingsDraft";

describe("Claude Code の表示の設定", () => {
  it("選んだ形は保存した設定に入り、読み直すと同じ形になる", () => {
    const saved = settingsOf({ ...draftOf({}), conversationView: "split" });
    expect(saved.conversationView).toBe("split");
    expect(draftOf(saved).conversationView).toBe("split");
  });

  it("既定のターミナルだけは、保存した設定に書かない", () => {
    expect(draftOf({}).conversationView).toBe("terminal");
    expect(settingsOf(draftOf({}))).not.toHaveProperty("conversationView");
  });
});

describe("チャットの背景の設定", () => {
  it("既定は、背景を出し、濃さを決めない", () => {
    expect(draftOf({}).conversationBackground).toBe(true);
    expect(settingsOf(draftOf({}))).not.toHaveProperty("conversationBackground");
    expect(settingsOf(draftOf({}))).not.toHaveProperty("conversationTint");
  });

  it("出さないことと、選んだ濃さは、保存した設定に入る", () => {
    const saved = settingsOf({ ...draftOf({}), conversationBackground: false, conversationTint: 65 });
    expect(saved).toMatchObject({ conversationBackground: false, conversationTint: 65 });
    expect(draftOf(saved)).toMatchObject({ conversationBackground: false, conversationTint: 65 });
  });
});

describe("背景の色と、チャットの画像の設定", () => {
  it("既定は、どれも選ばず、保存した設定に書かない", () => {
    expect(draftOf({})).toMatchObject({ backgroundColor: "", conversationBackgroundImage: "", conversationBackgroundColor: "" });
    const saved = settingsOf(draftOf({}));
    expect(saved).not.toHaveProperty("appearance");
    expect(saved).not.toHaveProperty("conversationBackgroundImage");
    expect(saved).not.toHaveProperty("conversationBackgroundColor");
  });

  it("選んだ色と画像は保存した設定に入り、読み直すと同じになる", () => {
    const chosen = { backgroundColor: "#102030", conversationBackgroundImage: "harbour.png", conversationBackgroundColor: "#1c2b3a" };
    const saved = settingsOf({ ...draftOf({}), ...chosen });
    expect(saved).toMatchObject({ appearance: { backgroundColor: "#102030" }, conversationBackgroundImage: "harbour.png", conversationBackgroundColor: "#1c2b3a" });
    expect(draftOf(saved)).toMatchObject(chosen);
  });
});

describe("プログラムの背景色の設定", () => {
  it("既定は、自動で余白を塗り、ヘッダーも合わせ、保存した設定に書かない", () => {
    expect(draftOf({})).toMatchObject({ programBackground: "auto", programBackgroundHeader: true });
    const saved = settingsOf(draftOf({}));
    expect(saved).not.toHaveProperty("programBackground");
    expect(saved).not.toHaveProperty("programBackgroundHeader");
  });

  it("選んだ形とヘッダーを合わせないことは保存した設定に入り、読み直すと同じになる", () => {
    const saved = settingsOf({ ...draftOf({}), programBackground: "always", programBackgroundHeader: false });
    expect(saved).toMatchObject({ programBackground: "always", programBackgroundHeader: false });
    expect(draftOf(saved)).toMatchObject({ programBackground: "always", programBackgroundHeader: false });
  });
});

describe("ライブラリの画像の名前が変わったとき", () => {
  it("ターミナルとチャットのうち、その画像を選んでいる欄を新しい名前にする", () => {
    const draft = { ...draftOf({}), background: "harbour.png", conversationBackgroundImage: "harbour.png" };
    expect(backgroundNameChanged(draft, "harbour.png", "port.png")).toEqual({ background: "port.png", conversationBackgroundImage: "port.png" });
  });

  it("消えた画像を選んでいる欄は、選んでいない状態にし、ほかの画像を選んでいる欄は変えない", () => {
    const draft = { ...draftOf({}), background: "dunes.png", conversationBackgroundImage: "harbour.png" };
    expect(backgroundNameChanged(draft, "harbour.png", "")).toEqual({ conversationBackgroundImage: "" });
  });
});

describe("チャットの操作の設定", () => {
  it("既定は、Enter で送り、前の発言を自動で読み込み、保存した設定に書かない", () => {
    expect(draftOf({})).toMatchObject({ conversationEnterSends: true, conversationAutoLoadEarlier: true });
    const saved = settingsOf(draftOf({}));
    expect(saved).not.toHaveProperty("conversationEnterSends");
    expect(saved).not.toHaveProperty("conversationAutoLoadEarlier");
  });

  it("Enter で送らないことと、自動で読み込まないことは、保存した設定に入り、読み直すと同じになる", () => {
    const saved = settingsOf({ ...draftOf({}), conversationEnterSends: false, conversationAutoLoadEarlier: false });
    expect(saved).toMatchObject({ conversationEnterSends: false, conversationAutoLoadEarlier: false });
    expect(draftOf(saved)).toMatchObject({ conversationEnterSends: false, conversationAutoLoadEarlier: false });
  });
});

describe("チャットの見た目の設定", () => {
  it("既定は、フォントサイズが空欄で、幅・フォント・行間が標準になり、保存した設定に書かない", () => {
    expect(draftOf({})).toMatchObject({ conversationFontSize: "", conversationWidth: "standard", conversationFont: "screen", conversationSpacing: "standard" });
    const saved = settingsOf(draftOf({}));
    for (const key of ["conversationFontSize", "conversationWidth", "conversationFont", "conversationSpacing"]) expect(saved).not.toHaveProperty(key);
  });

  it("選んだ見た目は保存した設定に入り、読み直すと同じになる", () => {
    const saved = settingsOf({ ...draftOf({}), conversationFontSize: "18", conversationWidth: "wide", conversationFont: "terminal", conversationSpacing: "relaxed" });
    expect(saved).toMatchObject({ conversationFontSize: 18, conversationWidth: "wide", conversationFont: "terminal", conversationSpacing: "relaxed" });
    expect(draftOf(saved)).toMatchObject({ conversationFontSize: "18", conversationWidth: "wide", conversationFont: "terminal", conversationSpacing: "relaxed" });
  });

  it("範囲の外のフォントサイズは、保存の前に使えない数として知らせる", () => {
    expect(unusableNumbers({ ...draftOf({}), conversationFontSize: "9" }).map((number) => number.field)).toEqual(["conversationFontSize"]);
    expect(unusableNumbers({ ...draftOf({}), conversationFontSize: "25" }).map((number) => number.field)).toEqual(["conversationFontSize"]);
    expect(unusableNumbers({ ...draftOf({}), conversationFontSize: "24" })).toEqual([]);
  });
});

describe("閉じたセッションを戻せる時間の設定", () => {
  it("既定は決めず、保存した設定に書かない（sshc エンジンの既定になる）", () => {
    expect(draftOf({}).undoCloseSeconds).toBeUndefined();
    expect(settingsOf(draftOf({}))).not.toHaveProperty("undoCloseSeconds");
  });

  it("オフ（0秒）も選んだ秒数も保存した設定に入り、読み直すと同じになる", () => {
    for (const seconds of [0, 120]) {
      const saved = settingsOf({ ...draftOf({}), undoCloseSeconds: seconds });
      expect(saved).toMatchObject({ undoCloseSeconds: seconds });
      expect(draftOf(saved).undoCloseSeconds).toBe(seconds);
    }
  });
});

describe("カーソル・文字・マウスの設定", () => {
  it("既定のままなら、保存した設定に何も書かない", () => {
    expect(settingsOf(draftOf({}))).toEqual({});
  });

  it("選んだカーソルと色は配色と同じ見た目に入り、マウスの設定はターミナルに入り、読み直すと同じになる", () => {
    const chosen = { palette: "nord", cursorStyle: "bar" as const, cursorWidth: 2, selectionBackground: "#264f78", fontWeight: 300, wordSeparators: " /", scrollOnInput: false };
    const saved = settingsOf({ ...draftOf({}), ...chosen });
    expect(saved).toEqual({
      appearance: { palette: "nord", cursorStyle: "bar", cursorWidth: 2, selectionBackground: "#264f78", fontWeight: 300 },
      wordSeparators: " /",
      scrollOnInput: false,
    });
    expect(draftOf(saved)).toMatchObject(chosen);
  });
});

describe("行と字の間隔・余白・背景画像の置き方・画面全体の表示の設定", () => {
  it("間隔と余白と置き方は見た目に、画面全体の表示はターミナルに入り、読み直すと同じになる", () => {
    const chosen = { lineHeight: 1.2, letterSpacing: 1, padding: 16, backgroundFit: "tile" as const, backgroundPosition: "top-left" as const, scrollbar: false, smoothScroll: true, inactivePaneOpacity: 70 };
    const saved = settingsOf({ ...draftOf({}), ...chosen });
    expect(saved).toEqual({
      appearance: { lineHeight: 1.2, letterSpacing: 1, padding: 16, backgroundFit: "tile", backgroundPosition: "top-left" },
      scrollbar: false,
      smoothScroll: true,
      inactivePaneOpacity: 70,
    });
    expect(draftOf(saved)).toMatchObject(chosen);
  });
});

describe("ライトのテーマの配色と、名前で書いたフォント", () => {
  it("配色とライト用の配色、名前で整えたフォントの並びは見た目に入り、読み直すと同じになる", () => {
    const saved = settingsOf({ ...draftOf({}), palette: "dracula", lightPalette: "github-light", fontFamily: " Cascadia Code ,, Consolas " });
    expect(saved).toEqual({ appearance: { palette: "dracula", lightPalette: "github-light", fontFamily: "Cascadia Code, Consolas" } });
    expect(draftOf(saved)).toMatchObject({ palette: "dracula", lightPalette: "github-light", fontFamily: "Cascadia Code, Consolas" });
  });

  it("配色がテーマに合わせるなら、ライト用の配色は保存しない", () => {
    expect(settingsOf({ ...draftOf({}), palette: "", lightPalette: "github-light" })).toEqual({});
  });
});
