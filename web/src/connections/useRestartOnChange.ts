import { useEffect, useRef } from "react";

// useRestartOnChange は、下書きのもとになった値（key）が変わったときに restart で下書きをやり直す。最初に開いたときは
// 呼ばない。下書きは、保存済みの値か、Vault をロックしたときに残した下書きから始まっているためである。
export function useRestartOnChange(key: string, restart: () => void): void {
  const startedFrom = useRef(key);
  const latestRestart = useRef(restart);
  latestRestart.current = restart;
  useEffect(() => {
    if (startedFrom.current === key) return;
    startedFrom.current = key;
    latestRestart.current();
  }, [key]);
}
