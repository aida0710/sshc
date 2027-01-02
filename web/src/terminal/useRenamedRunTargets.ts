import { useEffect, useEffectEvent, useRef } from "react";
import { useRunTargetNames } from "../api/runTargetNames";

// useRenamedRunTargets は、このマシンの接続先の接続名が変わったときに、リモートセッションの一覧と、このマシンの接続先の
// 一覧をそろえる。変わったことは、先に読んだほうに現れる。
export function useRenamedRunTargets({ hasEngines, knownAliases, readEnginesAgain, readDeclaredAgain }: {
  // hasEngines は、リモートセッションを1つでも足してあるか。
  hasEngines: boolean;
  // knownAliases は、このマシンの接続先の接続名である。接続先を読み直すたびに、新しい配列になる。
  knownAliases: readonly string[];
  readEnginesAgain: () => void;
  readDeclaredAgain: () => void;
}): void {
  // 接続先の変更は、リモートセッションの接続名を変えることも、残っていた行を外すこともある。
  const readEngines = useEffectEvent(() => { if (hasEngines) readEnginesAgain(); });
  useEffect(() => readEngines(), [knownAliases]);

  // ほかの画面が接続名を変えたときは、リモートセッションの枠の色などを引く、このマシンの接続先を読み直す。
  const runTargetNames = useRunTargetNames();
  const handled = useRef(runTargetNames);
  const readDeclared = useEffectEvent(readDeclaredAgain);
  useEffect(() => {
    const renamed = [...handled.current].some(([runTarget, name]) => runTargetNames.get(runTarget) !== name);
    handled.current = runTargetNames;
    if (renamed) readDeclared();
  }, [runTargetNames]);
}
