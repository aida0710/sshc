import { describe, expect, it } from "vitest";
import { differencesFrom, withDefaults } from "./settingsDefaults";

const defaults = { scrollbar: true, separators: "", speed: 1 };

describe("プリセットに書いていない設定", () => {
  it("既定の値で埋まり、オフ・0・空の文字列を選んだものは、そのまま残る", () => {
    expect(withDefaults(defaults, { scrollbar: false })).toEqual({ scrollbar: false, separators: "", speed: 1 });
    expect(withDefaults({ scrollbar: true, separators: " ", speed: 1 }, { separators: "", speed: 0 })).toEqual({ scrollbar: true, separators: "", speed: 0 });
  });

  it("既定の表に無い項目は、混ざらない", () => {
    expect(Object.keys(withDefaults(defaults, { speed: 2, fontSize: 20 } as { speed: number }))).toEqual(["scrollbar", "separators", "speed"]);
  });
});

describe("保存する形", () => {
  it("既定と違う項目だけを持ち、既定のままの項目は、名前も残さない", () => {
    expect(Object.keys(differencesFrom(defaults, { ...defaults }))).toEqual([]);
    expect(Object.entries(differencesFrom(defaults, { ...defaults, scrollbar: false }))).toEqual([["scrollbar", false]]);
  });

  it("ほかの設定も入った下書きを渡しても、既定の表にある項目だけを返す", () => {
    const draft = { ...defaults, speed: 3, fontSize: 20 };
    expect(Object.entries(differencesFrom(defaults, draft))).toEqual([["speed", 3]]);
  });
});
