import { apiClient } from "./client";
import { postJSON } from "./guards";
import { readOptions, type ReadScope } from "./readScope";
import type { components } from "./schema";
import { validateOpenAPISchema } from "./validators.generated";

export type TerminalRestoreOffer = components["schemas"]["TerminalRestoreOffer"];
export type TerminalRestoreSession = components["schemas"]["TerminalRestoreSession"];
export type TerminalRestoreResult = components["schemas"]["TerminalRestoreResult"];
export type TerminalRestoreRequest = components["schemas"]["TerminalRestoreRequest"];

// The sessions an engine had open when it last stopped (an update, a restart
// of the machine, a manual stop). The engine offers them once; restoring or
// declining ends the offer.
export type TerminalRestoreApi = {
  offer(): Promise<TerminalRestoreOffer>;
  restore(request: TerminalRestoreRequest): Promise<TerminalRestoreResult>;
  decline(): Promise<void>;
};

// base は、そのエンジンのターミナルの API である。このマシンなら /api/v1/terminal、リモートセッションなら、このマシンの
// エンジンが取り次ぐ /api/v1/engines/{runTarget}/terminal になる。reads は、セッションの一覧と同じく、開き直すかを聞く
// ための読み取りを終わらせる。
export function createTerminalRestoreApi(base: string, reads?: ReadScope): TerminalRestoreApi {
  const restorePath = `${base}/restore`;
  return {
    async offer() {
      return validateOpenAPISchema<TerminalRestoreOffer>("TerminalRestoreOffer", await apiClient.read(restorePath, readOptions(reads)));
    },
    async restore(request) {
      return validateOpenAPISchema<TerminalRestoreResult>("TerminalRestoreResult", await postJSON<unknown>(restorePath, request));
    },
    async decline() {
      await apiClient.mutate<unknown>(restorePath, { method: "DELETE" });
    },
  };
}

export const terminalRestoreApi = createTerminalRestoreApi("/api/v1/terminal");
