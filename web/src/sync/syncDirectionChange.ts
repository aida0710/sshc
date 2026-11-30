import type { SyncDirection } from "../api/sync";

// DirectionChange は、方向を変えると、このマシンの変更の扱いがどう変わるかである。送り始める
// （受信のみから送る側へ）ときは次の同期で送る変更を、送るのをやめる（受信のみへ）ときは送らずに残る
// 変更を、確かめる画面で並べる。送る側どうし（送受信と送信のみ）で変えても、送るものは変わらない。
export type DirectionChange = "unchanged" | "startsSending" | "stopsSending" | "keepsSending";

export function directionChange(current: SyncDirection, chosen: SyncDirection): DirectionChange {
  if (current === chosen) return "unchanged";
  const sendsNow = current !== "pull";
  const sendsNext = chosen !== "pull";
  if (sendsNow === sendsNext) return "keepsSending";
  return sendsNext ? "startsSending" : "stopsSending";
}
