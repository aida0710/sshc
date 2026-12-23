import { useEffect } from "react";
import { usePolling } from "../ui/usePolling";
import { transferManagerFor, transferManagersToFollow } from "./transferManager";

// transferQueuePollMs は、転送の一覧を読む間隔。進み具合を出すには十分に速く、エンジンの負担にもならない。
const transferQueuePollMs = 2_000;

// useTransferQueuePolling は、転送の一覧を読み続ける。転送はエンジンが行うので、タブが隠れていても読む。読むのは、
// 画面に出しているエンジンと、このブラウザがファイルを送受信している最中のほかのエンジンの一覧で、あとのほうは、
// 次の転送をその一覧から始めるためである。エンジンごとに読むので、答えないものが1つあっても、ほかは進む。
export function useTransferQueuePolling(shownRunTarget: string | null, enabled: boolean): void {
  usePolling(() => {
    for (const manager of transferManagersToFollow(shownRunTarget)) void manager.pollQueue().catch(() => undefined);
  }, { intervalMs: transferQueuePollMs, enabled, whileHidden: true, immediately: true });
  // 離れたエンジンに、このブラウザの転送も、一覧を読めるのを待っている転送も無ければ、答えを待っている読み取りを終わらせる。
  useEffect(() => () => {
    const left = transferManagerFor(shownRunTarget);
    if (!left.hasBrowserTransfers() && !left.waitsForListing()) left.endQueuePoll();
  }, [shownRunTarget]);
}
