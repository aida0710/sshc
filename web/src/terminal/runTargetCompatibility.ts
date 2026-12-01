import type { ApiError } from "../api/client";
import type { RunTargetCompatibility } from "../api/runTargetCompatibility";

// リモートセッションの互換の番号（remoteengine.Compatibility）についての判断。このマシンと接続先の番号が同じときだけ、
// 接続先をリモートセッションに使える。

// CompatibilitySides は、互換でないと断られたときの、このマシンと接続先の番号。remote の 0 は、番号を書かない
// 古い sshc。
export type CompatibilitySides = { thisMachine: number; remote: number };

// compatibilitySidesOf は、remote_engine_incompatible の断りから両方の番号を読む。ほかの断りでは null。
export function compatibilitySidesOf(refusal: ApiError | null): CompatibilitySides | null {
  if (refusal?.code !== "remote_engine_incompatible") return null;
  return refusal.problem?.runTargetCompatibility ?? null;
}

// isThisMachineOlder は、古いのがこのマシンの sshc かを返す。そのときは、接続先を更新しても使えるようにならず、
// このマシンの更新が要る。
export function isThisMachineOlder(sides: CompatibilitySides | null): boolean {
  return sides !== null && sides.remote > sides.thisMachine;
}

// CompatibilityChange は、更新で互換の番号がどう変わるか。to の null は、更新先の番号が分からないこと。
export type CompatibilityChange = { from: number; to: number | null };

// compatibilityChangeOf は、from の番号の sshc を target のバージョンへ更新したときの変わり方を返す。target の null は
// 最新のリリース（接続先の sshc update が入れるもの）。known は、このマシンのエンジンが知っている番号で、最新の
// リリースの番号を持つ。読めていなければ null。
export function compatibilityChangeOf({ known, from, target }: {
  known: RunTargetCompatibility | null;
  from: number;
  target: string | null;
}): CompatibilityChange {
  const latest = known?.latest;
  const reached = latest !== undefined && (target === null || target === latest.version);
  return { from, to: reached ? latest.compatibility : null };
}
