import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "../api/client";
import { useEngineApisOf } from "./engineApis";

// unansweredReads は、どの読み取りにも答えず、それぞれに渡された signal をパスごとに控える。
function unansweredReads() {
  const signals = new Map<string, AbortSignal | undefined>();
  vi.spyOn(apiClient, "read").mockImplementation((path, options) => {
    signals.set(path.replace(/^\/api\/v1\/engines\/mirage\//, ""), options?.signal);
    return new Promise(() => {});
  });
  return signals;
}

function chooseMirage() {
  const initialProps: { runTarget: string | null } = { runTarget: "mirage" };
  return renderHook(({ runTarget }: { runTarget: string | null }) => useEngineApisOf(runTarget), { initialProps });
}

afterEach(() => vi.restoreAllMocks());

describe("useEngineApisOf", () => {
  it("エンジンを離れると、画面を描くために待っている読み取りをどれも終わらせる", () => {
    const signals = unansweredReads();
    const { result, rerender } = chooseMirage();
    const { about, config, keys, knownHosts, recentConnections, secrets, settings, snippets, sync, update, vpn } = result.current;
    void Promise.allSettled([
      about.about(), config.overview(), config.history(), keys.inventory(), knownHosts.knownHosts(""), recentConnections.recentConnections(),
      secrets.passwordVault(), settings.terminalBackgrounds(), snippets.library(), sync.syncStatus(), update.updateStatus(), vpn.vpnOverview(),
    ]);
    expect(signals.size).toBe(12);

    rerender({ runTarget: null });
    expect([...signals].filter(([, signal]) => signal?.aborted !== true).map(([path]) => path)).toEqual([]);
  });

  it("エンジンを離れても、保存の前に設定のファイルを読んでいる操作は続ける", () => {
    const signals = unansweredReads();
    const { result, rerender } = chooseMirage();
    void result.current.config.file("/home/aoi/.ssh/config");
    rerender({ runTarget: null });
    expect([...signals.values()]).toEqual([undefined]);
  });
});
