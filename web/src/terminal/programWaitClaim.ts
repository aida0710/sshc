import { terminalNotificationTag } from "./notificationTags";
import type { SessionOnRunTarget } from "./useShowSessionOnRunTarget";

// 同じアドレスを開いているタブは、どれも同じ待ちを見つける。1つの待ちを1つのタブだけが知らせるように、先に見つけたタブが
// Web Locks で待ちを受け持つ。タブを閉じると、ブラウザがロックを返す。
const claimName = (session: SessionOnRunTarget, changedAt: string) => `sshc.program-wait.${terminalNotificationTag(session)}.${changedAt}`;

// claimProgramWait は、changedAt に始まった session の待ちを受け持つ。受け持てたら claimed を呼び、ほかのタブが受け持って
// いれば呼ばない。返す関数は、待ちが終わったときに受け持ちをやめる。Web Locks の無いブラウザでは、いつも受け持てる。
export function claimProgramWait({ session, changedAt }: { session: SessionOnRunTarget; changedAt: string }, claimed: () => void): () => void {
  const locks = globalThis.navigator?.locks as LockManager | undefined;
  if (locks === undefined) {
    claimed();
    return () => undefined;
  }
  let ended = false;
  let endHold = () => {};
  const waitEnded = new Promise<void>((resolve) => { endHold = resolve; });
  // 閉じる途中のページでは断られる。知らせる相手の画面が無くなるので、何もしない。
  void locks.request(claimName(session, changedAt), { ifAvailable: true }, (lock) => {
    if (lock === null || ended) return undefined;
    claimed();
    return waitEnded;
  }).catch(() => undefined);
  return () => {
    ended = true;
    endHold();
  };
}
