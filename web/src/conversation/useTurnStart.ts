import { useLayoutEffect, useRef, useState } from "react";

// useTurnStart は、いまの作業が始まった時刻を返す。ふつうは、Claude Code が作業中と報告した時刻（reportedAt）である。
//
// バックグラウンドのものを待っているあいだ（waitsForBackground）も、Claude Code は作業中と報告し続ける。そこへ次の文を
// 送ると、報告は作業中のまま変わらず、reportedAt は前の作業が始まった時刻のままになる。そのときは、この画面が次の
// 作業の始まりを見た時刻を返す。ページを読み直すと見た時刻は失われ、reportedAt に戻る。
export function useTurnStart({ working, waitsForBackground, reportedAt }: {
  working: boolean;
  waitsForBackground: boolean;
  reportedAt: string;
}): string {
  const [resumedAt, setResumedAt] = useState<string | null>(null);
  const waited = useRef(false);
  // 描く前に決める。あとで決めると、前の作業の長い時間が1コマ出る。
  useLayoutEffect(() => {
    if (waitsForBackground || !working) {
      waited.current = waitsForBackground;
      setResumedAt(null);
      return;
    }
    if (!waited.current) return;
    waited.current = false;
    setResumedAt(new Date().toISOString());
  }, [working, waitsForBackground]);
  return resumedAt ?? reportedAt;
}
