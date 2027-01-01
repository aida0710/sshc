import { useCallback, useEffect, useMemo, useState } from "react";
import type { TerminalSession } from "../api/terminalSessions";

export type SessionOnRunTarget = { runTarget: string | null; sessionId: string };

// SessionShowOutcome は、開こうとしたセッションがどうなったかである。shown は開いた、gone は読み終えた一覧に
// もう無かった（閉じられていた）、unlisted はエンジンが一覧を断った（Vault のロックなど）ので確かめられなかった。
export type SessionShowOutcome = "shown" | "gone" | "unlisted";

// ShowSessionOnRunTarget は、セッションを開く。保存していない下書きがあってエンジンを替えられないときは false を
// 返す。そのあと画面で下書きを破棄すると決めたら、そのとき開いて onOutcome を呼ぶ。残すと決めたら呼ばない。
export type ShowSessionOnRunTarget = (target: SessionOnRunTarget, onOutcome?: (outcome: SessionShowOutcome) => void) => boolean;

type PendingShow = SessionOnRunTarget & {
  // from は、開くと決めたときのエンジンである。エンジンを選び替えた描画の前には、まだこのエンジンが出ている。
  from: string | null;
  // switched は、開く先のエンジンに一度替わったか。替わったあとで離れたら、ユーザーが選び直したということ。
  switched: boolean;
  onOutcome: ((outcome: SessionShowOutcome) => void) | undefined;
};

// useShowSessionOnRunTarget は、セッションを、そのエンジンを選んでから開く。状態ごとの並びの行と、セッションの
// 履歴の戻る・進むが使う。ほかの sshc エンジンのセッションなら、まずそのエンジンを選び、一覧を読み終えてから
// 開く。分割表示とセッションの選択はエンジンごとにあるので、選び替える前に開くと、前のエンジンの選択として
// 残ってしまう。読み終えた一覧に無ければ（閉じられていた）、何もしない。そのときはエンジンを選んだときの
// いつもの動きで、前に開いていたセッションが出る。
//
// jumping は、エンジンを替えて開くのを待っているセッションである。待つあいだは、そのエンジンで前に開いていた
// セッションが一度出るので、見たセッションの履歴はこれを見て、その途中を足さない。
export function useShowSessionOnRunTarget({ runTarget, sessions, sessionsLoaded, sessionsRefused = false, showSession, selectRunTarget }: {
  runTarget: string | null;
  sessions: readonly TerminalSession[];
  sessionsLoaded: boolean;
  // sessionsRefused は、エンジンが一覧を断ったか。断ったときの一覧は空なので、セッションが閉じたとは言えない。
  sessionsRefused?: boolean;
  showSession: (id: string) => void;
  // selectRunTarget は、画面が使うエンジンを替えて whenSelected を行う。保存していない下書きがあって替えられないときは
  // false を返し、下書きを破棄すると決めたときに、替えて whenSelected を行う（RunTargetsState の select）。
  selectRunTarget: (runTarget: string | null, whenSelected: () => void) => boolean;
}): { show: ShowSessionOnRunTarget; jumping: SessionOnRunTarget | null } {
  const [pending, setPending] = useState<PendingShow | null>(null);

  useEffect(() => {
    if (pending === null) return;
    // 待つあいだにほかのエンジンを選び直したら、この要求は終わり。あとで同じエンジンへ戻ったときに開かない。
    if (pending.runTarget !== runTarget) {
      if (pending.switched || runTarget !== pending.from) setPending(null);
      return;
    }
    if (!sessionsLoaded) {
      if (!pending.switched) setPending({ ...pending, switched: true });
      return;
    }
    setPending(null);
    if (sessions.some((session) => session.id === pending.sessionId)) {
      showSession(pending.sessionId);
      pending.onOutcome?.("shown");
      return;
    }
    pending.onOutcome?.(sessionsRefused ? "unlisted" : "gone");
  }, [pending, runTarget, sessions, sessionsLoaded, sessionsRefused, showSession]);

  const show = useCallback<ShowSessionOnRunTarget>((target, onOutcome) => {
    if (target.runTarget === runTarget) {
      // 替えたばかりのエンジンの一覧を待っているあいだは、読み終えてから開く。閉じていたかを確かめるため。
      if (!sessionsLoaded) {
        setPending({ ...target, from: runTarget, switched: true, onOutcome });
        return true;
      }
      setPending(null);
      showSession(target.sessionId);
      onOutcome?.("shown");
      return true;
    }
    return selectRunTarget(target.runTarget, () => setPending({ ...target, from: runTarget, switched: false, onOutcome }));
  }, [runTarget, selectRunTarget, sessionsLoaded, showSession]);

  const jumping = useMemo(
    () => (pending === null ? null : { runTarget: pending.runTarget, sessionId: pending.sessionId }),
    [pending],
  );
  return { show, jumping };
}
