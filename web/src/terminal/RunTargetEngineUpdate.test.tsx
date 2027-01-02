import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RemoteEnginesApi } from "../api/remoteEngines";
import { readRunTargetCompatibility } from "../api/runTargetCompatibility";
import { engineActionLog } from "../testing/engineActionLog";
import { RunTargetEngineUpdate } from "./RunTargetEngineUpdate";

// 互換の番号は、このマシンのエンジンに尋ねる。テストでは答えを決めておく。
vi.mock("../api/runTargetCompatibility", () => ({ readRunTargetCompatibility: vi.fn() }));

beforeEach(() => {
  vi.mocked(readRunTargetCompatibility).mockResolvedValue({ current: 5 });
});

function enginesApi(): RemoteEnginesApi {
  return {
    status: vi.fn(async () => ({ alias: "r100", version: "v0.53.0", vault: true, unlocked: true, passwordless: false, sessions: 0 })),
    control: vi.fn(async () => ({ generation: 1 })),
    actionLog: vi.fn(async () => engineActionLog()),
  } as unknown as RemoteEnginesApi;
}

describe("RunTargetEngineUpdate", () => {
  // 読み直しても互換でないと断られると、親は描き直されて、新しい onUpdated を渡す。
  it("更新の成功1回につき、onUpdated が新しい関数になっても、読み直しを1回だけ頼む", async () => {
    const user = userEvent.setup();
    const api = enginesApi();
    const shown = (onUpdated: () => void) => (
      <RunTargetEngineUpdate alias="r100" api={api} remoteVersion="v0.53.0" localVersion="v0.54.0" sides={{ thisMachine: 5, remote: 4 }} vaultRevision={0} onUpdated={onUpdated}>
        {null}
      </RunTargetEngineUpdate>
    );
    const readAgain = vi.fn();
    const { rerender } = render(shown(readAgain));
    await user.click(screen.getByRole("button", { name: "Update r100" }));
    expect(await screen.findByText("Updated.")).toBeVisible();
    await waitFor(() => expect(readAgain).toHaveBeenCalledOnce());

    const readAgainAfterRefusal = vi.fn();
    rerender(shown(readAgainAfterRefusal));
    expect(readAgainAfterRefusal).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Update r100" }));
    await waitFor(() => expect(readAgainAfterRefusal).toHaveBeenCalledOnce());
    expect(readAgain).toHaveBeenCalledOnce();
  });
});
