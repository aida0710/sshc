import { useState } from "react";
import { offlineScene, type OfflineCover, type OfflineScene } from "./offlineCover";

// useHiddenOfflineNotice は、切れたターミナルの知らせ（TerminalOfflineNotice）を、スマホで指で払って隠したかである。
// 隠すのは同じ場面のあいだだけで、別の場面へ移ったら（再試行をあきらめた、つなぎ直しが断られた）また出す。ターミナルを
// 離れて戻ったときも、また出す。隠したままにすると、［閉じる］や［鍵を確認］のような操作へ戻れなくなる。隠している
// あいだも、最後の画面は薄いままで、切れていることは分かる。
//
// onScreen は、このターミナルが画面に出ているかである。ほかの画面へ移っても、ターミナルは作り直されずに残るので、
// 画面から外れたときに忘れる。
export function useHiddenOfflineNotice(cover: OfflineCover | null, onScreen: boolean): { hidden: boolean; hide: () => void } {
  const [hiddenScene, setHiddenScene] = useState<OfflineScene | null>(null);
  const scene = cover === null ? null : offlineScene(cover);
  if (hiddenScene !== null && (hiddenScene !== scene || !onScreen)) setHiddenScene(null);
  return { hidden: scene !== null && scene === hiddenScene, hide: () => setHiddenScene(scene) };
}
