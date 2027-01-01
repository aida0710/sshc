import type { LeaveRequest } from "./useSectionRoute";

// continueAfterDiscard は、下書きを破棄すると決めたあとに、blocker が止めた操作を続ける。blocker を外すか、下書きを
// 捨ててから呼ぶ。残っていると、続けた操作をまた止める。
export function continueAfterDiscard(stopped: LeaveRequest, onNavigateLocation: ((url: string) => void) | undefined) {
  if (stopped.afterDiscard !== undefined) stopped.afterDiscard();
  else onNavigateLocation?.(`${stopped.pathname}${stopped.search}`);
}
