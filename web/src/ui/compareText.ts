// 接続先が数百あっても並べ替えのたびに作り直さないよう、比べる道具は1つだけ作る。
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

// compareText は、名前を並べるときの比べ方。数字は数として比べ（web-2はweb-10より先）、大文字と小文字は区別しない。
export function compareText(left: string, right: string): number {
  return collator.compare(left, right);
}
