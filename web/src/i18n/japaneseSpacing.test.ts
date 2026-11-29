import { describe, expect, it } from "vitest";
import { japanesePages, japaneseRepositoryDocuments, type JapanesePage } from "../testing/japaneseDocuments";
import { ja } from "./messages";

// docs/writing-style.md の「日本語と英数字、インラインコードの間には、原則として空白を入れません」を見る。
// 空白の向こうが英数字かインラインコード（`）か括弧のとき、日本語との間の半角の空白を誤りとする。
const japanese = String.raw`[ぁ-ヿ㐀-鿿]`;
const latin = String.raw`[A-Za-z0-9\x60]`;
const spaceBetween = new RegExp(String.raw`${japanese} (?:${latin}|\()|(?:${latin}|\)) ${japanese}`, "u");
const inlineCode = /(`+)(.+?)\1/gu;
// 画面の文言の引用（［…］「…」）は、画面と同じ字のまま書く。画面の文言は件数や番号の前に空白を置くことがある
// （「フォルダの確認 {count}件」）。
const quoted = /［[^］]*］|「[^」]*」/gu;

function masked(text: string): string {
  return text
    .replace(inlineCode, (_match, ticks: string, content: string) => ticks + "x".repeat(content.length) + ticks)
    .replace(quoted, (match) => match[0] + "x".repeat(match.length - 2) + match[match.length - 1]);
}

function spacedLines(page: JapanesePage): string[] {
  const found: string[] = [];
  let fenced = false;
  page.lines.forEach((line, index) => {
    const head = line.trimStart();
    if (head.startsWith("```") || head.startsWith("~~~")) fenced = !fenced;
    // VitePress の囲み（::: warning 見出し）は、種類と見出しの間に空白が要る。
    if (fenced || head.startsWith(":::")) return;
    if (spaceBetween.test(masked(line))) found.push(`${page.path}:${index + 1} ${line.trim().slice(0, 80)}`);
  });
  return found;
}

describe("日本語と英数字の間の空白", () => {
  it("画面の文に入れない", () => {
    const spaced = Object.entries(ja).filter(([, text]) => spaceBetween.test(masked(text))).map(([key, text]) => `${key} ${text}`);
    expect(spaced).toEqual([]);
  });

  it("pages、README、AGENTS.md、docs/の文書に入れない", () => {
    expect([...japanesePages(), ...japaneseRepositoryDocuments()].flatMap(spacedLines)).toEqual([]);
  });

  it("見つける形と見逃さない形を例で確かめる", () => {
    expect(spaceBetween.test(masked("Goのテスト と `make test` を流す"))).toBe(true);
    expect(spaceBetween.test(masked("バージョン v0.70.0 に含める"))).toBe(true);
    expect(spaceBetween.test(masked("Goのテストと`make test`を流す"))).toBe(false);
    expect(spaceBetween.test(masked("［フォルダの確認 3件］を開く"))).toBe(false);
    expect(spaceBetween.test(masked("`ls -la ホーム`を実行"))).toBe(false);
  });
});
