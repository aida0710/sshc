import { useEffect, useRef } from "react";
import { createUserOperationReporter, type UserOperationReceiver } from "./userOperationReporter";

// ユーザーの操作として数える出来事。
//   - input は、ソフトウェアキーボードの入力のため。keydown が来ないものがある。
//   - ポインタの移動は数えない。机が揺れただけでも起きるので、席を離れていてもロックされなくなる。
const operationEvents = ["keydown", "input", "pointerdown", "wheel"] as const;

// useUserOperationReport は、ユーザーが画面を操作しているあいだ、vaults にそれを知らせる。Vault は、最後の
// 知らせから自動ロックの時間を数える。定期の読み取りや、ターミナルの出力では知らせない。開いたままのタブが、
// Vault を開いたままにしないためである。
export function useUserOperationReport({ enabled, vaults }: { enabled: boolean; vaults: readonly UserOperationReceiver[] }): void {
  const latestVaults = useRef(vaults);
  latestVaults.current = vaults;

  useEffect(() => {
    if (!enabled) return;
    const reporter = createUserOperationReporter(() => latestVaults.current);
    const onOperation = (event: Event) => {
      // スクリプトが作った出来事（タッチのスクロールを写した wheel など）は、ユーザーの操作ではない。
      if (event.isTrusted) reporter.operated();
    };
    // ターミナルやダイアログは、受け取った操作を外へ伝えないことがある。先に受け取る capture で聞く。
    const listening = { capture: true, passive: true };
    for (const type of operationEvents) window.addEventListener(type, onOperation, listening);
    return () => {
      reporter.stop();
      for (const type of operationEvents) window.removeEventListener(type, onOperation, listening);
    };
  }, [enabled]);
}
