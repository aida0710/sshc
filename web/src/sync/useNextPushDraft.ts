import { useEffect, useState } from "react";
import type { SyncApi, SyncPushDraft } from "../api/sync";

// NextPushDraft は、次の送信が送る変更を読んだ結果である。caught は、読めなかったときの例外。
export type NextPushDraft = { phase: "loading" } | { phase: "ready"; draft: SyncPushDraft } | { phase: "failed"; caught: unknown };

// useNextPushDraft は、使い始めたときに一度だけ、次の送信が送る変更を読む。方向を変えるダイアログが、
// 確かめる時点の一覧を見せるのに使う。画面が定期的に読む下書き（useSyncStatus）は、受信のみのマシンでは読まない
// ので使わない。
export function useNextPushDraft(api: Pick<SyncApi, "syncPushDraft">): NextPushDraft {
  const [state, setState] = useState<NextPushDraft>({ phase: "loading" });
  useEffect(() => {
    let current = true;
    api.syncPushDraft().then(
      (draft) => {
        if (current) setState({ phase: "ready", draft });
      },
      (caught: unknown) => {
        if (current) setState({ phase: "failed", caught });
      },
    );
    return () => {
      current = false;
    };
  }, [api]);
  return state;
}
