import { shownFilePath } from "../android/shownFilePath";
import type { EffectiveChange } from "../api/config";
import type { Translate } from "../i18n/context";

type ValueSource = NonNullable<EffectiveChange["beforeSources"]>[number];

// SourceMove は、値は同じで、読み込み元が before から after へ変わった項目のまとまりである。
type SourceMove = { before: string; after: string; keywords: string[] };

// splitEffectiveChanges は、エンジンが返した最終的な設定値の変化を、値の変わった項目と、読み込み元だけが変わった項目に
// 分ける。エンジンは、値が同じでも書いてある場所が変わった項目を変化として返す。接続先を別のグループへ移すと、すべての
// 項目がそうなるので、読み込み元の変わり方が同じ項目を1つにまとめる。
export function splitEffectiveChanges(changes: readonly EffectiveChange[], t: Translate): { valueChanges: EffectiveChange[]; sourceMoves: SourceMove[] } {
  const valueChanges: EffectiveChange[] = [];
  const sourceMoves: SourceMove[] = [];
  for (const change of changes) {
    if (!hasSameValues(change)) {
      valueChanges.push(change);
      continue;
    }
    const { before, after } = sourceMoveOf(change, t);
    const alike = sourceMoves.find((move) => move.before === before && move.after === after);
    if (alike === undefined) sourceMoves.push({ before, after, keywords: [change.keyword] });
    else alike.keywords.push(change.keyword);
  }
  return { valueChanges, sourceMoves };
}

function hasSameValues({ before, after }: EffectiveChange): boolean {
  return before.length === after.length && before.every((value, index) => value === after[index]);
}

function sourceMoveOf({ beforeSources = [], afterSources = [] }: EffectiveChange, t: Translate): { before: string; after: string } {
  const files = { before: listedOnce(beforeSources.map(fileOf)), after: listedOnce(afterSources.map(fileOf)) };
  if (files.before !== files.after) return files;
  // 同じファイルの中で移ったときは、ファイルだけでは前後が同じに見えるので、Host か Match の条件も添える。
  const blockOf = (source: ValueSource) => t("preview.sourceBlock", { file: fileOf(source), condition: source.condition ?? "" });
  return { before: listedOnce(beforeSources.map(blockOf)), after: listedOnce(afterSources.map(blockOf)) };
}

function fileOf(source: ValueSource): string {
  return shownFilePath(source.path ?? source.absolute ?? "");
}

function listedOnce(places: string[]): string {
  return [...new Set(places)].join(", ");
}
