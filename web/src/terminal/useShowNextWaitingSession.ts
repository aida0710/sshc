import { useCallback } from "react";
import { useTranslate } from "../i18n/context";
import { useToast } from "../ui/useToast";
import { nextWaitingSession } from "./nextWaitingSession";
import type { RunTargetActivitySource } from "./sessionActivity";
import type { SessionOnRunTarget, ShowSessionOnRunTarget } from "./useShowSessionOnRunTarget";
import { useShowsHiddenWorkspaces } from "./workspaceTreeState";

// noneWaitingToastKey は、続けて押したときに、同じ知らせを出し直さず、出ている知らせを保つための key である。
const noneWaitingToastKey = "no-waiting-session";

// useShowNextWaitingSession は、次の対応待ちのセッション（nextWaitingSession）を開く。無ければ、無いことを短く知らせる。
// 何も起こらないと、キーが効かなかったのか、待っているものが無いのかを見分けられない。
export function useShowNextWaitingSession({ sources, current, show }: {
  sources: readonly RunTargetActivitySource[];
  // current は、いま見ているセッション。ターミナルの画面の外では null。
  current: SessionOnRunTarget | null;
  show: ShowSessionOnRunTarget;
}): () => void {
  const t = useTranslate();
  const showToast = useToast();
  const showHidden = useShowsHiddenWorkspaces();
  return useCallback(() => {
    const next = nextWaitingSession({ sources, current, showHidden, t });
    if (next === null) {
      showToast(t("sessionActivity.noneWaiting"), { key: noneWaitingToastKey });
      return;
    }
    show(next);
  }, [current, show, showHidden, showToast, sources, t]);
}
