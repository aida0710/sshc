import { useEffect, useEffectEvent, useRef } from "react";
import { runTargetName, useRunTargetNames } from "../api/runTargetNames";
import { useThisMachineSettings } from "../settings/settingsStore";
import { keepRenamedLastRunTarget, keepRenamedTabRunTarget } from "../settings/tabRunTarget";
import { keepRenamedPanes } from "../sftp/sftpPaneStorage";
import { keepRenamedComposerDrafts } from "./composerDrafts";

// useRenamedRunTargets は、リモートセッションに足した接続先の接続名が変わったときに、古い名前のまま残るものを新しい名前に
// する。変わったことは、リモートセッションの一覧か、このマシンの接続先の一覧の、先に読んだほうに現れる。
export function useRenamedRunTargets({ engines, knownAliases, readEnginesAgain, readDeclaredAgain }: {
  engines: readonly string[];
  // knownAliases は、このマシンの接続先の接続名である。
  knownAliases: readonly string[];
  readEnginesAgain: () => void;
  readDeclaredAgain: () => void;
}): void {
  const runTargetNames = useRunTargetNames();
  const { renames } = runTargetNames;
  const settingsRead = useThisMachineSettings().document !== null;

  // このタブに保存したもの。
  useEffect(() => {
    if (renames.size === 0) return;
    keepRenamedTabRunTarget();
    for (const [from, to] of renames) keepRenamedComposerDrafts(from, to);
  }, [renames]);

  // このマシンのエンジンに保存したもの。エンジンは中を読まないので、画面が書き換える。
  useEffect(() => {
    if (!settingsRead) return;
    for (const [from, to] of renames) {
      keepRenamedLastRunTarget(from, to);
      keepRenamedPanes(from, to);
    }
  }, [renames, settingsRead]);

  // このマシンの接続先に無い接続名のリモートセッションは、接続名が変わったのかもしれない。
  const readEnginesIfUndeclared = useEffectEvent(() => {
    if (engines.some((runTarget) => !knownAliases.includes(runTargetName(runTarget)))) readEnginesAgain();
  });
  useEffect(() => readEnginesIfUndeclared(), [knownAliases]);

  // 接続名が変わったと知ったら、枠の色などを引くこのマシンの接続先も読み直す。一覧も読み直し、新しい接続名で前から
  // 残っていた行を消す。
  const readBothAgain = useEffectEvent(() => {
    readEnginesAgain();
    readDeclaredAgain();
  });
  const handled = useRef(runTargetNames);
  useEffect(() => {
    if (handled.current === runTargetNames) return;
    handled.current = runTargetNames;
    readBothAgain();
  }, [runTargetNames]);
}
