import { readRunTargetCompatibility, type RunTargetCompatibility } from "../api/runTargetCompatibility";
import { useTranslate, type Translate } from "../i18n/context";
import { useLoad } from "../ui/useLoad";
import { compatibilityChangeOf, type CompatibilityChange, type CompatibilitySides } from "./runTargetCompatibility";

// UpdatedSide は、更新する sshc がどちらか。remote の sides は、互換でないと断られている接続先を更新するときの
// 両方の番号で、つながっている接続先（番号はこのマシンと同じ）では null。
export type UpdatedSide =
  | { kind: "thisMachine" }
  | { kind: "remote"; alias: string; sides: CompatibilitySides | null };

// RunTargetCompatibilityChange は、更新の確認に、リモートセッションの互換の番号がどう変わるか（「5 → 6」）と、
// それで相手の sshc の更新が要るかを出す。番号はこのマシンのエンジンに尋ね、答えるまでは何も出さない。
// target は更新先のバージョンで、null は最新のリリース（接続先の sshc update が入れるもの）。
export function RunTargetCompatibilityChange({ side, target, read = readRunTargetCompatibility }: {
  side: UpdatedSide;
  target: string | null;
  read?: () => Promise<RunTargetCompatibility>;
}) {
  const t = useTranslate();
  const load = useLoad(read);
  if (load.state === "loading") return null;
  const known = load.state === "loaded" ? load.value : null;
  const from = side.kind === "remote" && side.sides !== null ? side.sides.remote : known?.current;
  if (from === undefined) return null;
  const change = compatibilityChangeOf({ known, from, target });
  return (
    // 番号の変わり方と、それで要ることは、行を分けて読ませる。
    <p data-run-target-compatibility-change>
      <span className="block">{compatibilityChangeText(t, change)}</span>
      {change.to === null ? null : <span className="block">{compatibilityConsequenceText(t, change, side)}</span>}
    </p>
  );
}

// compatibilityNumberText は、互換の番号。番号を書かない古い sshc（0）は「なし」。
export function compatibilityNumberText(t: Translate, compatibility: number): string {
  return compatibility === 0 ? t("compatibility.none") : String(compatibility);
}

function compatibilityChangeText(t: Translate, change: CompatibilityChange): string {
  const from = compatibilityNumberText(t, change.from);
  return change.to === null ? t("compatibility.changeUnknown", { from }) : t("compatibility.change", { from, to: String(change.to) });
}

// compatibilityConsequenceText は、番号の変わり方から、相手の sshc の更新が要るかを言う。
function compatibilityConsequenceText(t: Translate, change: CompatibilityChange, side: UpdatedSide): string {
  if (side.kind === "thisMachine") {
    return t(change.to === change.from ? "compatibility.sameForThisMachine" : "compatibility.changesForThisMachine");
  }
  if (side.sides !== null) {
    const thisMachine = String(side.sides.thisMachine);
    return t(change.to === side.sides.thisMachine ? "compatibility.matchesThisMachine" : "compatibility.differsFromThisMachine", { alias: side.alias, thisMachine });
  }
  return t(change.to === change.from ? "compatibility.sameForRemote" : "compatibility.changesForRemote", { alias: side.alias });
}
