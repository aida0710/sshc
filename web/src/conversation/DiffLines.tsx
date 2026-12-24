import { Fragment } from "react";

function diffLineColor(line: string): string {
  if (line.startsWith("+")) return "text-live";
  if (line.startsWith("-")) return "text-danger";
  return "";
}

// DiffLines は、差分の足す行と消す行に色を付けて描く。改行を保つ枠（pre）の中に置く。
export function DiffLines({ text }: { text: string }) {
  return text.split("\n").map((line, index) => (
    <Fragment key={index}>{index === 0 ? null : "\n"}<span className={diffLineColor(line)}>{line}</span></Fragment>
  ));
}
