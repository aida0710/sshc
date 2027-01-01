import { useEffect, useId, useState } from "react";
import { useEngineApis } from "../shell/engineApis";
import { heldDraft, releaseHeldDraft, reportUnsavedInput, type InputLeftOut } from "./draftsAcrossLock";

// 下書きはエンジンごとに分ける。別のエンジンの同じ画面に戻さないためである。
function useDraftId(name: string): string {
  const { runTarget } = useEngineApis();
  return `${runTarget ?? ""}\u0000${name}`;
}

// useHeldDraft は、Vault をロックしたときに name の画面が残した下書きを返す。無ければ null。画面が開いたときに一度だけ
// 渡し、開き直したときには渡さない。
export function useHeldDraft<Draft>(name: string): Draft | null {
  const id = useDraftId(name);
  const [held] = useState(() => heldDraft(id) as Draft | null);
  useEffect(() => releaseHeldDraft(id), [id]);
  return held;
}

// useDraftHeldOnLock は、name の画面の保存していない下書きを、ロックのあいだ残すものとして伝える。draft には、
// シークレットを除いた値だけを入れる。保存していないものが無ければ null を渡す。leftOut は、draft に入れなかった入力である。
export function useDraftHeldOnLock(name: string, draft: object | null, leftOut: InputLeftOut = "nothing"): void {
  const id = useDraftId(name);
  useEffect(() => reportUnsavedInput(id, draft === null ? null : { draft, leftOut }));
  useEffect(() => () => reportUnsavedInput(id, null), [id]);
}

// useInputLostOnLock は、ロックすると消える、保存していない入力があることを伝える。消えるのがシークレットの値だけなら、
// leftOut に secrets を渡す。
export function useInputLostOnLock(present: boolean, leftOut: Exclude<InputLeftOut, "nothing"> = "changes"): void {
  const id = useId();
  useEffect(() => {
    if (!present) return;
    reportUnsavedInput(id, { draft: null, leftOut });
    return () => reportUnsavedInput(id, null);
  }, [id, leftOut, present]);
}
