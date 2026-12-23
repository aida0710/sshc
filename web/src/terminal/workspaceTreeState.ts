import { useMemo } from "react";
import { parseMachineStateJSON } from "../settings/machineState";
import { interfaceState, useThisMachineSettings } from "../settings/settingsStore";

// サイドバーのワークスペースの木の、たたみ方と出し方である。どちらも、このマシンの画面の状態に残す。

// useShowsHiddenWorkspaces は、隠したワークスペースもサイドバーに出すと選んでいるか。
export function useShowsHiddenWorkspaces(): boolean {
  return interfaceState(useThisMachineSettings().document, "showHiddenTerminalWorkspaces") === "true";
}

// useCollapsedWorkspaces は、木でたたんでいるワークスペースの識別子である。
export function useCollapsedWorkspaces(): ReadonlySet<string> {
  const stored = interfaceState(useThisMachineSettings().document, "collapsedTerminalWorkspaces");
  return useMemo(() => {
    const ids: unknown = parseMachineStateJSON(stored, []);
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : []);
  }, [stored]);
}
