import type { EffectiveResponse } from "../api/diagnostics";
import { jumpHopNames } from "../connections/jumpHops";

// connectionsOnRoute は、alias へ接続するときに通る接続先の名前を、alias を含めて返す。VPN プロファイルは、接続先の
// ほかに、途中の踏み台にも付けられる。
export function connectionsOnRoute(alias: string, route: EffectiveResponse["route"]): string[] {
  return [alias, ...route.flatMap(({ hop }) => jumpHopNames(hop))];
}
