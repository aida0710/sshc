import { ApiError, apiClient, type MutationOptions, type Problem } from "./client";


export function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("invalid_response");
  }
  return value as Record<string, unknown>;
}

export function asString(value: unknown): string {
  if (typeof value !== "string") throw new Error("invalid_response");
  return value;
}

const jsonHeaders = { "Content-Type": "application/json" } as const;

export function toProblem(error: unknown): Problem {
  if (error instanceof ApiError && error.problem !== null) return error.problem;
  if (error instanceof ApiError) return { code: error.code, message: "request rejected" };
  return { code: "request_failed", message: "request rejected" };
}

// issueAction asks the engine for the one-time token that confirms an operation it gates. base is the API of the
// engine that will do the operation (engineApiBase): a token is checked by the engine that issued it.
export function issueAction(kind: string, target: string, base = "/api/v1"): Promise<string> {
  return issueActionExplainedLocally({ kind, target, base, locallyHandledCodes: [] });
}

// issueActionExplainedLocally は、locallyHandledCodes の断りを画面が自分で説明する操作のための issueAction である。
// 確認のトークンを作るときも、確認する操作と同じ理由で断られることがある。
export async function issueActionExplainedLocally({ kind, target, base, locallyHandledCodes }: {
  kind: string;
  target: string;
  base: string;
  locallyHandledCodes: readonly string[];
}): Promise<string> {
  const response = await apiClient.mutate<unknown>(`${base}/actions`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ kind, target }),
  }, { locallyHandledCodes });
  return asString(asRecord(response).token);
}

export type JSONRequest = {
  signal?: AbortSignal;
  method: "POST" | "PUT" | "PATCH";
  body: unknown;
  // A confirmation token from issueAction, for operations the engine gates.
  actionToken?: string;
  // Problem codes the caller explains itself instead of the shared handler.
  locallyHandledCodes?: readonly string[];
  // See MutationOptions: a refusal the endpoint explains in its own body.
  refusalStatus?: number;
  // このブラウザの登録トークン。ほかのブラウザをサインアウトさせ、このブラウザを残す操作に添える。
  browserToken?: string;
};

// Every JSON mutation goes through here so the content type, the action
// header and the local-handling options are spelled once.
export function sendJSON<T>(path: string, request: JSONRequest): Promise<T> {
  const headers: Record<string, string> = { ...jsonHeaders };
  if (request.actionToken) headers["X-SSHC-Action"] = request.actionToken;
  if (request.browserToken) headers["X-SSHC-Browser"] = request.browserToken;
  const options: MutationOptions = {
    ...(request.locallyHandledCodes === undefined ? {} : { locallyHandledCodes: request.locallyHandledCodes }),
    ...(request.refusalStatus === undefined ? {} : { refusalStatus: request.refusalStatus }),
  };
  return apiClient.mutate<T>(path, { method: request.method, headers, body: JSON.stringify(request.body), ...(request.signal === undefined ? {} : { signal: request.signal }) }, options);
}

export function postJSON<T>(
  path: string,
  body: unknown,
  options: Pick<JSONRequest, "actionToken" | "locallyHandledCodes" | "browserToken" | "signal"> = {},
): Promise<T> {
  return sendJSON<T>(path, { method: "POST", body, ...options });
}

export function putJSON<T>(path: string, body: unknown, locallyHandledCodes?: readonly string[]): Promise<T> {
  return sendJSON<T>(path, { method: "PUT", body, ...(locallyHandledCodes === undefined ? {} : { locallyHandledCodes }) });
}

export function patchJSON<T>(path: string, body: unknown, actionToken?: string): Promise<T> {
  return sendJSON<T>(path, { method: "PATCH", body, ...(actionToken === undefined ? {} : { actionToken }) });
}

export async function postEmpty<T>(path: string, options: MutationOptions = {}): Promise<T> {
  return apiClient.mutate<T>(path, { method: "POST" }, options);
}
