import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { ConfigApi, Overview } from "../api/config";
import { useDeclaredConfigs } from "./useDeclaredConfigs";

// overviewColouring は、alias の接続に colour を付けた SSH の設定の答え。
function overviewColouring(alias: string, colour: string): Overview {
  return {
    hosts: [], files: [],
    metadata: { hosts: [{ identity: { path: "config", alias }, colour }] },
  } as unknown as Overview;
}

function configAnswering(overview: Overview): Pick<ConfigApi, "overview"> & { overview: ReturnType<typeof vi.fn> } {
  return { overview: vi.fn().mockResolvedValue(overview) };
}

it("このマシンで接続の色を変えてからリモートセッションを選ぶと、前の色を経ずにその色になる", async () => {
  const thisMachine = configAnswering(overviewColouring("pelican", "#ff0000"));
  const remote = configAnswering(overviewColouring("mirage", "#00ff00"));
  const { result, rerender } = renderHook(
    ({ section, shown }: { section: "Home" | "Connections"; shown: Pick<ConfigApi, "overview"> }) =>
      useDeclaredConfigs({ enabled: true, section, thisMachine, shown }),
    { initialProps: { section: "Home", shown: thisMachine } },
  );
  await act(async () => {});
  rerender({ section: "Home", shown: remote });
  await act(async () => {});
  rerender({ section: "Home", shown: thisMachine });
  await act(async () => {});

  thisMachine.overview.mockResolvedValue(overviewColouring("pelican", "#0000ff"));
  rerender({ section: "Connections", shown: thisMachine });
  await act(async () => {});
  rerender({ section: "Connections", shown: remote });

  expect(result.current.thisMachine.hostColour.get("pelican")).toBe("#0000ff");
});

it("リモートセッションを選んでいる間、画面の接続先はそのエンジンのもので、このマシンのものも持ち続ける", async () => {
  const thisMachine = configAnswering(overviewColouring("pelican", "#ff0000"));
  const remote = configAnswering(overviewColouring("mirage", "#00ff00"));
  const { result, rerender } = renderHook(
    ({ shown }: { shown: Pick<ConfigApi, "overview"> }) =>
      useDeclaredConfigs({ enabled: true, section: "Home", thisMachine, shown }),
    { initialProps: { shown: thisMachine } },
  );
  await act(async () => {});
  expect(result.current.shown.hostColour.get("pelican")).toBe("#ff0000");

  rerender({ shown: remote });
  expect(result.current.shown.read).toBe(false);
  expect(result.current.thisMachine.hostColour.get("pelican")).toBe("#ff0000");
  await act(async () => {});
  expect(result.current.shown.hostColour.get("mirage")).toBe("#00ff00");
  expect(result.current.shown.hostColour.has("pelican")).toBe(false);
});

it("このマシンを選んでいる間は、SSH の設定を1回の表示につき1度だけ読む", async () => {
  const thisMachine = configAnswering(overviewColouring("pelican", "#ff0000"));
  renderHook(() => useDeclaredConfigs({ enabled: true, section: "Home", thisMachine, shown: thisMachine }));
  await act(async () => {});
  expect(thisMachine.overview).toHaveBeenCalledTimes(1);
});
