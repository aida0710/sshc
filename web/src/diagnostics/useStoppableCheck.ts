import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// CheckStoppedError は、検査が失敗したのではなく、ユーザーが停止したか、画面が結果を待つのをやめたことを表す。
export class CheckStoppedError extends Error {
  constructor() {
    super("the check was stopped");
    this.name = "CheckStoppedError";
  }
}

export type StoppableCheck = {
  // state が stopped なのは、ユーザーが停止してから、次の検査を始めるか reset するまでである。
  state: "idle" | "waiting" | "stopped";
  // run は work を始める。停止すると、work の答えを待たずに CheckStoppedError で終わる。work は signal で要求を中断する。
  run: <T>(work: (signal: AbortSignal) => Promise<T>) => Promise<T>;
  // stop は、ユーザーの操作で停止する。
  stop: () => void;
  // reset は、別の接続先に替わったときに、待っている検査を中断して初めの状態に戻す。
  reset: () => void;
};

// useStoppableCheck は、結果まで分単位で待つことのある検査を、途中で停止できるようにする。
//
// 画面を離れたときも中断する。離れたあとは結果を見ることも停止することもできず、sshcエンジンだけが VPN ルートの起動と
// 承認を待ち続けるからである。
export function useStoppableCheck(): StoppableCheck {
  const waiting = useRef<AbortController | null>(null);
  const [state, setState] = useState<StoppableCheck["state"]>("idle");

  const abortWaiting = useCallback(() => {
    waiting.current?.abort(new CheckStoppedError());
    waiting.current = null;
  }, []);

  const run = useCallback(async <T,>(work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController();
    const { signal } = controller;
    waiting.current = controller;
    setState("waiting");
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
    });
    try {
      return await Promise.race([work(signal), stopped]);
    } finally {
      if (waiting.current === controller) {
        waiting.current = null;
        setState("idle");
      }
    }
  }, []);

  const stop = useCallback(() => {
    abortWaiting();
    setState("stopped");
  }, [abortWaiting]);

  const reset = useCallback(() => {
    abortWaiting();
    setState("idle");
  }, [abortWaiting]);

  useEffect(() => abortWaiting, [abortWaiting]);

  return useMemo(() => ({ state, run, stop, reset }), [state, run, stop, reset]);
}
