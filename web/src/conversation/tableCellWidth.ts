import { markdownNodeText, type MarkdownElement } from "./markdownNodeText";

// readableCellWidth は、表の列が縮んでよい幅（字の大きさの倍数）である。日本語はどの字のあいだでも折り返せるので、
// 決めないと、列の多い表は1字の幅まで縮んで縦に並ぶ。7字なら、スマホの幅（412px）に長い文の列が3つ収まる。
// tableCellWidthClass の min-w-[7em]（余白を除いた幅）と同じ値にする。
const readableCellWidth = 7;

// 半角の字の幅は、全角の字のおよそ 0.6 倍である（等幅の字体のコード）。
const narrowCharacterWidth = 0.6;
const narrowCharacter = /[\u0020-\u024f\uff61-\uff9f]/;

function estimatedWidth(text: string): number {
  return [...text].reduce((total, character) => total + (narrowCharacter.test(character) ? narrowCharacterWidth : 1), 0);
}

// tableCellWidthClass は、表のセルが縮むときの決まりを返す。短い文は折り返さず、長い文は readableCellWidth まで縮む。
// 収まらない表は、外側の枠が横にスクロールする。
export function tableCellWidthClass(cell: MarkdownElement | undefined): string {
  if (cell === undefined) return "";
  return estimatedWidth(markdownNodeText(cell)) <= readableCellWidth ? "whitespace-nowrap" : "box-content min-w-[7em]";
}
