import { useState } from "react";
import type { VPNOverview } from "../api/vpn";
import { useTranslate } from "../i18n/context";
import { useEngineApis } from "../shell/engineApis";
import { InlinePanel } from "../ui/InlinePanel";
import { usePolling } from "../ui/usePolling";
import { routeProgressIntervalMs } from "./vpnOverviewPolling";
import { vpnPhases } from "./vpnPhases";
import { VPNRoute } from "./VPNRoute";

// VPNRouteWait は、connections のどれかが経由する VPN ルートの起動を待っているあいだ、どのルートの何を待っているかを
// 表示する。待っているルートが無ければ何も出さない。結果を待っているあいだだけ置く。
//
// 始めた直後には読まない。VPN を経由しない接続はたいてい最初の間隔より早く終わり、ルートの状態を読む必要が無い。
export function VPNRouteWait({ connections }: { connections: readonly string[] }) {
  const t = useTranslate();
  const { vpn } = useEngineApis();
  const [overview, setOverview] = useState<VPNOverview | null>(null);
  usePolling(async (isCurrent) => {
    const next = await vpn.vpnOverview({ waitForRoutes: false });
    if (isCurrent()) setOverview(next);
  }, { intervalMs: routeProgressIntervalMs });

  const starting = overview === null ? undefined : routeStartingFor(connections, overview);
  const phase = vpnPhases[starting?.phase ?? ""];
  if (starting === undefined || phase === undefined) return null;
  return (
    <InlinePanel>
      <p role="status" className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink">
        <VPNRoute name={starting.profile.name} />
        <span>{t(phase)}</span>
      </p>
    </InlinePanel>
  );
}

// routeStartingFor は、connections のどれかが経由し、いま起動しているルートを返す。ssh はホップの名前を小文字にして
// 照らすので、大文字と小文字を区別しない。
function routeStartingFor(connections: readonly string[], overview: VPNOverview) {
  const names = new Set(connections.map((name) => name.toLowerCase()));
  return overview.profiles.find((status) => status.phase !== undefined && status.connections.some((name) => names.has(name.toLowerCase())));
}
