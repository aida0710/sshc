import type { RunTargetCompatibility } from "../api/runTargetCompatibility";
import type { Translate } from "../i18n/context";
import { compatibilityNumberText } from "../terminal/RunTargetCompatibilityChange";
import type { Fact } from "../ui/FactRows";

// compatibilityFacts は、更新の欄に出すリモートセッションの互換の番号の行。使っている sshc の番号に、新しい
// バージョン（latestVersion。無ければ undefined）の番号を添え、更新する前に番号が変わるかを見比べられるようにする。
// 新しいバージョンの番号は、エンジンが読めたものがそのバージョンのときだけ添える。番号を読めていなければ行を出さない。
export function compatibilityFacts({ t, compatibility, latestVersion }: {
  t: Translate;
  compatibility: RunTargetCompatibility | null;
  latestVersion: string | undefined;
}): Fact[] {
  if (compatibility === null) return [];
  const current = compatibilityNumberText(t, compatibility.current);
  const latest = compatibility.latest;
  const value = latestVersion !== undefined && latest?.version === latestVersion
    ? t("about.compatibilityWithLatest", { current, version: latest.version, latest: compatibilityNumberText(t, latest.compatibility) })
    : current;
  return [{ label: t("about.compatibility"), value }];
}
