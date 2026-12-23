import { apiClient } from "./client";
import { patchJSON, postJSON, putJSON } from "./guards";
import { readOptions, type ReadScope } from "./readScope";
import type { components } from "./schema";
import { unattendedRequest } from "./unattendedRequest";
import { validateOpenAPISchema } from "./validators.generated";

export type TerminalWorkspace = components["schemas"]["TerminalWorkspace"];
export type TerminalWorkspaceList = components["schemas"]["TerminalWorkspaceList"];
export type UpdateTerminalWorkspaceRequest = components["schemas"]["UpdateTerminalWorkspaceRequest"];

// The built-in workspaces the engine always has. They cannot be deleted, and
// an empty name means the screen shows its own name for them.
export const defaultWorkspaceId = "default";
export const agentsWorkspaceId = "agents";

export type TerminalWorkspacesApi = {
  list(): Promise<TerminalWorkspaceList>;
  create(name: string): Promise<TerminalWorkspace>;
  update(id: string, change: UpdateTerminalWorkspaceRequest): Promise<TerminalWorkspace>;
  remove(id: string): Promise<TerminalWorkspaceList>;
  // move puts the workspace before beforeId, or at the end when it is null,
  // and answers every workspace in the new order.
  move(id: string, beforeId: string | null): Promise<TerminalWorkspaceList>;
};

function validateList(value: unknown): TerminalWorkspaceList {
  return validateOpenAPISchema<TerminalWorkspaceList>("TerminalWorkspaceList", value);
}

function validateWorkspace(value: unknown): TerminalWorkspace {
  return validateOpenAPISchema<TerminalWorkspace>("TerminalWorkspace", value);
}

// The terminal workspaces of one engine: the named groups the session list is
// drawn in. Moving a session between them is a session operation
// (moveTerminalSession). `base` is the engine's terminal API and `reads` ends its
// list reads, as for sessions.
export function createTerminalWorkspacesApi(base: string, reads?: ReadScope): TerminalWorkspacesApi {
  const workspacePath = (id: string) => `${base}/workspaces/${encodeURIComponent(id)}`;
  return {
    async list() {
      return validateList(await apiClient.read(`${base}/workspaces`, { ...readOptions(reads), ...unattendedRequest }));
    },
    async create(name) {
      return validateWorkspace(await postJSON<unknown>(`${base}/workspaces`, { name }));
    },
    async update(id, change) {
      return validateWorkspace(await patchJSON<unknown>(workspacePath(id), change));
    },
    async remove(id) {
      return validateList(await apiClient.mutate<unknown>(workspacePath(id), { method: "DELETE" }));
    },
    async move(id, beforeId) {
      return validateList(await putJSON<unknown>(`${workspacePath(id)}/position`, beforeId === null ? {} : { beforeId }));
    },
  };
}

// This machine's own terminal workspaces.
export const terminalWorkspacesApi = createTerminalWorkspacesApi("/api/v1/terminal");
