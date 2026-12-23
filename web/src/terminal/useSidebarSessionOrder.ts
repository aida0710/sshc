import { useMemo } from "react";
import { useTranslate } from "../i18n/context";
import type { RunTargetActivitySource } from "./sessionActivity";
import { useSessionListGrouping } from "./sessionListGrouping";
import { sidebarSessionOrder, type SidebarSession } from "./sidebarSessionOrder";
import { useCollapsedWorkspaces, useShowsHiddenWorkspaces } from "./workspaceTreeState";

// useSidebarSessionOrder は、サイドバーに今出ている並び（sidebarSessionOrder）。サイドバーを隠しているあいだも同じ。
export function useSidebarSessionOrder(sources: readonly RunTargetActivitySource[]): readonly SidebarSession[] {
  const t = useTranslate();
  const grouping = useSessionListGrouping();
  const showHidden = useShowsHiddenWorkspaces();
  const collapsed = useCollapsedWorkspaces();
  return useMemo(() => sidebarSessionOrder({ grouping, sources, showHidden, collapsed, t }), [collapsed, grouping, showHidden, sources, t]);
}
