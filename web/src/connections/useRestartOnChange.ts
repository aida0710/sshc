import { useEffect, useRef, useState } from "react";

// useRestartOnChange は、下書きのもとになった値（key）が変わったときに restart で下書きをやり直す。最初に開いたときは
// 呼ばない。下書きは、保存済みの値か、Vault をロックしたときに残した下書きから始まっているためである。
// 返すのは、key が変わってからやり直すまでのあいだかである。そのあいだ、下書きは前の値をもとにしたままなので、新しい値と
// 合わせて判定しない。
export function useRestartOnChange(key: string, restart: () => void): boolean {
  const [startedFrom, setStartedFrom] = useState(key);
  const latestRestart = useRef(restart);
  latestRestart.current = restart;
  useEffect(() => {
    if (startedFrom === key) return;
    setStartedFrom(key);
    latestRestart.current();
  }, [key, startedFrom]);
  return startedFrom !== key;
}
