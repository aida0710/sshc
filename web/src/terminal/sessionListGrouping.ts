import { keepMachineState } from "../settings/machineState";
import { interfaceState, useThisMachineSettings } from "../settings/settingsStore";

// SessionListGrouping は、サイドバーのセッションの並べ方である。workspace はワークスペースごと（既定）、status は
// 状態ごと（Activity）。選んだものは、たたんだワークスペースと同じく、このマシンの画面の状態に残す。
export type SessionListGrouping = "workspace" | "status";

const statusGrouping = "status";

export function useSessionListGrouping(): SessionListGrouping {
  return interfaceState(useThisMachineSettings().document, "sessionListGrouping") === statusGrouping ? "status" : "workspace";
}

// keepSessionListGrouping は、並べ方を残す。既定の並べ方は値を消して残す。
export function keepSessionListGrouping(grouping: SessionListGrouping): void {
  keepMachineState("sessionListGrouping", grouping === "status" ? statusGrouping : "");
}
