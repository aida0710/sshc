import { useEffect, useRef } from "react";
import { Notice } from "../ui/surface";

// KeyOperationFailure は、フォームを開かない操作（公開鍵の表示、ssh-agentからの削除、ゴミ箱からの復元など）が失敗した
// 理由。一覧の下の方の行から操作しても気付けるように、出したときに見える所までスクロールする。
export function KeyOperationFailure({ failure }: { failure: string }) {
  const notice = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // jsdom には scrollIntoView が無い。
    notice.current?.scrollIntoView?.({ block: "nearest" });
  }, [failure]);
  return (
    <div ref={notice}>
      <Notice tone="danger">{failure}</Notice>
    </div>
  );
}
