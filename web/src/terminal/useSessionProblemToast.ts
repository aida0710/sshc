import { useEffect, useRef } from "react";
import { useToast } from "../ui/useToast";

// useSessionProblemToast は、セッションの操作（開く・閉じる・つなぎ直す）が失敗した理由を、出たときに知らせとしても出す。
// 理由はサイドバーに残るが、スマホではサイドバーが隠れていて、PC でも隠せる。どの画面にいても気づけるようにする。
// サイドバーが見えている（sidebarShown）ときは、同じことを2か所に出さないよう、知らせは出さない。サイドバーの
// 見え方が変わっただけでは、出ている理由を知らせ直さない。
export function useSessionProblemToast(problem: string, { sidebarShown }: { sidebarShown: boolean }): void {
  const showToast = useToast();
  const shown = useRef(sidebarShown);
  shown.current = sidebarShown;
  useEffect(() => {
    if (problem !== "" && !shown.current) showToast(problem);
  }, [problem, showToast]);
}
