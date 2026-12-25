import { describe, expect, it } from "vitest";
import { applicationSourceFiles } from "../testing/applicationSources";
import { jsxElements } from "../testing/jsxElements";

// ダイアログの見出しは DialogHeading に載せる（2026-12-25、字の太さと大きさ、余白、閉じ方がダイアログごとに違って
// いたのをそろえた）。この検査は、ModalShell の labelledBy が指す見出しを、同じファイルの中で手で書いたものを見つける。
// 外すものは、見出しの前の行に dialog-heading-exempt と理由を書く。
const exemption = "dialog-heading-exempt";
const headingTags = ["h1", "h2", "h3", "h4"];

const fileOf = (where: string) => where.slice(0, where.lastIndexOf(":"));

// attributeValue は、属性の値を書いたままの形（"…" か {…}）で返す。labelledBy と id が同じものを指すかを比べる。
function attributeValue(attributes: string, name: string): string | undefined {
  return new RegExp(`\\b${name}=("[^"]*"|\\{\`[^\`]*\`\\}|\\{[^}]*\\})`).exec(attributes)?.[1];
}

describe("the heading of a dialog", () => {
  it("is a DialogHeading", () => {
    const dialogs = jsxElements("ModalShell").map((dialog) => ({ file: fileOf(dialog.where), labelledBy: attributeValue(dialog.attributes, "labelledBy") }));
    const offenders = headingTags
      .flatMap((tag) => jsxElements(tag))
      .filter((heading) => dialogs.some((dialog) => dialog.file === fileOf(heading.where) && dialog.labelledBy === attributeValue(heading.attributes, "id")))
      .filter((heading) => !heading.previousLine.includes(exemption))
      .map((heading) => heading.where);

    expect(dialogs.length).toBeGreaterThan(0);
    expect(offenders, `use DialogHeading for these headings, or say why not:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("is told apart from the panel, whose padding and direction the layout decides", () => {
    const offenders = jsxElements("ModalShell")
      .filter((dialog) => /panelClassName=(?:"[^"]*|\{[^}]*)\b(?:p[xytblr]?-\d|flex-col|gap-\d)/.test(dialog.attributes))
      .map((dialog) => dialog.where);

    expect(offenders, `choose layout inline or bands instead of writing the padding:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("stays in place while the DialogScrollBody under it scrolls", () => {
    const offenders = applicationSourceFiles()
      .filter((file) => file.text.includes("<ModalShell"))
      .filter((file) => /"flex min-h-0 flex-col [^"]*overflow-y-auto p-\d/.test(file.text))
      .map((file) => file.name);

    expect(offenders, `put what scrolls in a DialogScrollBody, whose rows do not shrink:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("closes with the row of buttons fixed at the bottom or with the ×, not with both", () => {
    const offenders = applicationSourceFiles()
      .filter((file) => file.text.includes("<ModalShell"))
      .filter((file) => /<DialogHeading\b/.test(file.text) && / close=\{\{/.test(file.text) && /<ActionArea placement="band"/.test(file.text))
      .map((file) => file.name);

    expect(offenders, `these dialogs have both a × and a row of buttons at the bottom:\n${offenders.join("\n")}`).toEqual([]);
  });
});
