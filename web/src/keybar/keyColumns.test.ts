import { describe, expect, it } from "vitest";
import { claudeCodeKeyBarLayout, defaultKeyBarLayout } from "./keyBarLayout";
import { keyColumns } from "./keyColumns";

// 幅 360px のスマホの、いつも出す段。1列は 34px で、字は 12px。
const phoneRow = { minimumColumnWidth: 34, fontSize: 12 };

const customKey = (label: string) => ({ label, text: label });

describe("keyColumns", () => {
  it("用意した並びのキーは、どれも1列に収まる", () => {
    const keys = [defaultKeyBarLayout, claudeCodeKeyBarLayout].flatMap((layout) => [...layout.keys, ...layout.moreKeys]);

    expect(keys.filter((key) => keyColumns(key, phoneRow) !== 1)).toEqual([]);
  });

  it("半角の名前は、4文字までは1列、上限の8文字では2列を使う", () => {
    expect(keyColumns(customKey("make"), phoneRow)).toBe(1);
    expect(keyColumns(customKey("git pull"), phoneRow)).toBe(2);
  });

  it("全角の名前は、半角より少ない文字数で列を増やし、上限の8文字では3列を使う", () => {
    expect(keyColumns(customKey("送信"), phoneRow)).toBe(1);
    expect(keyColumns(customKey("デプロイ"), phoneRow)).toBe(2);
    expect(keyColumns(customKey("ログを表示します"), phoneRow)).toBe(3);
  });

  it("列の幅が広い並びでは、同じ名前でも列を増やさない", () => {
    expect(keyColumns(customKey("status"), phoneRow)).toBe(2);
    expect(keyColumns(customKey("status"), { minimumColumnWidth: 50, fontSize: 12 })).toBe(1);
  });
});
