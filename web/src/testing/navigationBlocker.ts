import { act } from "@testing-library/react";
import type { LeaveRequest, NavigationBlocker } from "../routing/useSectionRoute";

// captureNavigationBlocker は、画面が onNavigationBlockerChange で登録する blocker を
// 受け取り、テストから画面の移動を試せるようにする。blocker が無ければ移動は通る。
export function captureNavigationBlocker() {
  let blocker: NavigationBlocker | null = null;
  function ask(request: LeaveRequest): boolean {
    let allowed = true;
    act(() => {
      allowed = blocker?.(request) ?? true;
    });
    return allowed;
  }
  return {
    onNavigationBlockerChange: (next: NavigationBlocker | null) => {
      blocker = next;
    },
    registered: () => blocker !== null,
    // tryNavigate は、pathname と search への移動を blocker に通し、通ったかを返す。
    tryNavigate: (pathname: string, search = ""): boolean => ask({ pathname, search }),
    // askToLeave は、移らずに離れてよいかを blocker に尋ね（useSectionRoute の mayLeaveFor）、通ったかを返す。
    askToLeave: (afterDiscard: () => void): boolean => ask({ pathname: "/terminal", search: "", afterDiscard }),
  };
}
