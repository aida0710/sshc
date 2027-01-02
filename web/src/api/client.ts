import type { components } from "./schema";
import { clearSessionCSRF } from "../session/bootstrap";
import { longRequest, withinConnectionLimit } from "./connectionLimit";
import { currentEnginePath } from "./runTargetNames";
import { validateAPIRequest, validateAPIResponse, validateOpenAPISchema } from "./validators.generated";
import { isWorkspaceRefusal } from "./workspaceRefusals";

export type HealthResponse = components["schemas"]["HealthResponse"];
export type Problem = components["schemas"]["Problem"];

export type RequestFailureDiagnostic = Readonly<{
  code: string;
  status: number;
  method: string;
  path: string;
  detail?: string;
}>;

type RequestFailureOptions = Readonly<{
  signal?: AbortSignal;
  locallyHandledCodes?: readonly string[];
}>;

export type MutationOptions = RequestFailureOptions & Readonly<{
  // The status under which the endpoint answers a refusal with its declared
  // response body (the blockers of a key relocation or restore) instead of a
  // Problem. That body is returned like a success; a Problem under the same
  // status still fails as an ApiError.
  refusalStatus?: number;
}>;

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly problem: Problem | null;

  constructor(code: string, status: number, problem: Problem | null) {
    super(code);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.problem = problem;
  }
}

export function failureCode(error: unknown): string {
  return error instanceof ApiError ? error.code : "";
}

// failurePath は、engine が失敗の原因として示したファイルのパスを返す。示していなければ空。
export function failurePath(error: unknown): string {
  return error instanceof ApiError ? (error.problem?.path ?? "") : "";
}

async function readProblem(response: Response): Promise<Problem | null> {
  try {
    const payload: unknown = await response.json();
    return validateOpenAPISchema<Problem>("Problem", payload);
  } catch {
    return null;
  }
}

// SessionEnding は、セッションがどう終わったかである。
export type SessionEnding = Readonly<{
  // keptRegistration は、サインアウトしたのに、このブラウザの登録をエンジンから消せなかった理由の code である。
  keptRegistration?: string;
  // reentryFailure は、登録は有効なはずなのに、エンジンが失敗して入り直せなかった理由の code である。
  reentryFailure?: string;
}>;

// SessionReentry は、ブラウザの登録で入り直した結果である。入り直せなければ、セッションの終わりを返す。
export type SessionReentry = Readonly<{ csrfToken: string }> | Readonly<{ ending: SessionEnding }>;

let onLocked: (() => void) | null = null;
let reenterSession: (() => Promise<SessionReentry>) | null = null;
let onSessionEnded: ((ending: SessionEnding) => void) | null = null;
let onRequestFailed: ((diagnostic: RequestFailureDiagnostic) => void) | null = null;
const reportedResponses = new WeakSet<Response>();

export function whenLocked(handler: (() => void) | null) {
  onLocked = handler;
}

// whenSessionRefused は、セッションが切れたときに入り直す方法を受け取る。登録していなければ、切れた時点で終わる。
export function whenSessionRefused(reenter: (() => Promise<SessionReentry>) | null) {
  reenterSession = reenter;
}

export function whenSessionEnded(handler: ((ending: SessionEnding) => void) | null) {
  onSessionEnded = handler;
}

export function whenRequestFailed(handler: ((diagnostic: RequestFailureDiagnostic) => void) | null) {
  onRequestFailed = handler;
}

function diagnosticPath(path: string): string {
  try {
    return new URL(path, window.location.origin).pathname;
  } catch {
    return "/api";
  }
}

function notifyFailure(diagnostic: RequestFailureDiagnostic) {
  if (["vault_locked", "session_required", "invalid_session", "invalid_csrf"].includes(diagnostic.code)) return;
  // 4xxは各操作画面が入力不備や競合を具体的に説明する。共通通知まで重ねると
  // alertが二重になり、画面readerにも同じ失敗を二度伝えてしまう。workspaceを使えない
  // 拒否だけは、どの画面も説明しないので共通通知に出す。
  if (diagnostic.status >= 400 && diagnostic.status < 500 && !isWorkspaceRefusal(diagnostic.code)) return;
  // 更新確認は任意のbackground taskであり、製品操作の失敗ではない。
  if (diagnostic.code === "update_check_failed") return;
  // 実行先のsshcエンジンに届かない理由は、実行先の一覧・セッションの一覧・エンジンの情報が
  // 接続先で何をすればよいかと一緒に出す。共通通知は理由を言えないので重ねない。
  if (diagnostic.code.startsWith("remote_engine_")) return;
  onRequestFailed?.(diagnostic);
}

function notifyNetworkFailure(method: string, path: string) {
  notifyFailure({ code: "network_request_failed", status: 0, method, path: diagnosticPath(path) });
}

// RequestLine は、失敗の診断に書く要求のメソッドとパスである。
type RequestLine = { method: string; path: string };

function notifyResponseFailure(response: Response, problem: Problem | null, { method, path }: RequestLine) {
  if (reportedResponses.has(response)) return;
  reportedResponses.add(response);
  const code = problem?.code ?? "request_failed";
  const detail = problem?.detail;
  notifyFailure({
    code,
    status: response.status,
    method,
    path: diagnosticPath(path),
    ...(typeof detail === "string" && detail !== "" ? { detail } : {}),
  });
}

async function isDeclaredRefusal(response: Response, options: MutationOptions): Promise<boolean> {
  return response.status === options.refusalStatus && (await readProblem(response.clone())) === null;
}

async function failure(response: Response, request: RequestLine, options: RequestFailureOptions = {}): Promise<ApiError> {
  const problem = await readProblem(response);
  const code = problem?.code ?? "request_failed";
  if (code === "vault_locked") onLocked?.();
  if (!options.locallyHandledCodes?.includes(code)) {
    notifyResponseFailure(response, problem, request);
  }
  return new ApiError(code, response.status, problem);
}

function validateHealth(value: unknown): HealthResponse {
  try {
    return validateOpenAPISchema<HealthResponse>("HealthResponse", value);
  } catch {
    throw new Error("invalid_health_response");
  }
}

let csrfToken: string | null = null;

function apiPath(path: string): string {
  return new URL(path, window.location.origin).pathname;
}

async function validatedJSON<T>(response: Response, method: string, path: string): Promise<T> {
  const payload: unknown = await response.json();
  return validateAPIResponse<T>(method, apiPath(path), { status: response.status, body: payload });
}

function validateJSONRequest(method: string, path: string, init: RequestInit): void {
  const headers = new Headers(init.headers);
  if (!headers.get("Content-Type")?.toLowerCase().startsWith("application/json") || typeof init.body !== "string") return;
  let payload: unknown;
  try {
    payload = JSON.parse(init.body) as unknown;
  } catch {
    throw new Error("invalid_request");
  }
  validateAPIRequest(method, apiPath(path), payload);
}

function endSession(rejectedToken: string, ending: SessionEnding) {
  // A token installed after this request left belongs to a newer session.
  if (csrfToken !== rejectedToken) return;
  csrfToken = null;
  clearSessionCSRF();
  onSessionEnded?.(ending);
}

let reentryInProgress: Promise<SessionReentry> | null = null;

// tokenAfterRefusal は、rejectedToken を断られた要求を送り直すためのトークンを返す。同時に断られた要求は、1回の
// 入り直しを共有する。null は、入り直せずにセッションが終わったことを表す。
async function tokenAfterRefusal(rejectedToken: string): Promise<string | null> {
  if (csrfToken !== rejectedToken) return csrfToken;
  if (reenterSession === null) {
    endSession(rejectedToken, {});
    return null;
  }
  reentryInProgress ??= reenterSession().finally(() => { reentryInProgress = null; });
  const reentry = await reentryInProgress;
  // 待っているあいだに、サインアウトしたか、ほかの要求が終わらせていれば、それに従う。
  if (csrfToken !== rejectedToken) return csrfToken;
  if ("ending" in reentry) {
    endSession(rejectedToken, reentry.ending);
    return null;
  }
  csrfToken = reentry.csrfToken;
  return csrfToken;
}

// refusedForSession は、エンジンが、要求の中身を見る前にセッションを断ったかを返す。
//
// エンジンはトークンを確かめてから更新する（POST /api/v1/session/renew も、ほかの要求と同じく X-SSHC-CSRF を検証する）。
// 断られたトークンは新しいものに替えられないので、このブラウザの登録で入り直す。invalid_csrf は、ほかのタブが先に
// 新しいセッションへ入ったときにも返る。タブは同じ cookie を使うからである。
async function refusedForSession(response: Response): Promise<boolean> {
  if (response.status !== 401 && response.status !== 403) return false;
  const code = (await readProblem(response.clone()))?.code;
  return response.status === 401 ? code === "session_required" || code === "invalid_session" : code === "invalid_csrf";
}

async function sendWithToken(path: string, init: RequestInit, token: string): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("X-SSHC-CSRF", token);
  const send = () => fetch(currentEnginePath(path), { ...init, credentials: "same-origin", headers });
  const long = longRequest(init.method ?? "GET", path);
  return long === null ? send() : withinConnectionLimit(long, init.signal, send);
}

// requestWithSession は、セッションが切れていれば入り直し、同じ要求を1回だけ送り直す。エンジンはセッションを要求の
// 処理より先に確かめるので、断られた要求は何もしていない。入り直してもまた断られたら、繰り返さずに終わる。
async function requestWithSession(path: string, init: RequestInit, token: string): Promise<Response> {
  const response = await sendWithToken(path, init, token);
  if (!(await refusedForSession(response))) return response;
  const renewedToken = await tokenAfterRefusal(token);
  if (renewedToken === null) return response;
  const retried = await sendWithToken(path, init, renewedToken);
  if (await refusedForSession(retried)) endSession(renewedToken, {});
  return retried;
}

export const apiClient = {
  setCSRF(token: string) {
    csrfToken = token;
  },
  clear() {
    csrfToken = null;
    clearSessionCSRF();
  },
  // leaveWithRegistrationKept は、サインアウトしたがこのブラウザの登録を消せなかったときに、その理由を添えて
  // セッションの終わりの画面へ移す。
  leaveWithRegistrationKept(reason: string) {
    this.clear();
    onSessionEnded?.({ keptRegistration: reason });
  },
  async health(): Promise<HealthResponse> {
    let response: Response;
    try {
      response = await fetch("/api/v1/health", { credentials: "same-origin" });
    } catch (error) {
      notifyNetworkFailure("GET", "/api/v1/health");
      throw error;
    }
    if (!response.ok) throw await failure(response, { method: "GET", path: "/api/v1/health" });
    // Keep the stable health-specific diagnostic while the actual contract is
    // still generated from HealthResponse in OpenAPI.
    return validateHealth(await response.json());
  },
  async read(path: string, options: RequestFailureOptions = {}): Promise<unknown> {
    return validatedJSON<unknown>(await this.readResponse(path, options), "GET", path);
  },
  // readResponse is read for a body that is not JSON (a file preview): the
  // caller reads the body and its headers, and a failure is the same ApiError.
  async readResponse(path: string, options: RequestFailureOptions = {}): Promise<Response> {
    if (!csrfToken) throw new Error("csrf_unavailable");
    let response: Response;
    try {
      response = await requestWithSession(path, options.signal === undefined ? {} : { signal: options.signal }, csrfToken);
    } catch (error) {
      if (!options.signal?.aborted && !options.locallyHandledCodes?.includes("network_request_failed")) notifyNetworkFailure("GET", path);
      throw error;
    }
    if (!response.ok) throw await failure(response, { method: "GET", path }, options);
    return response;
  },
  async send(path: string, init: RequestInit, options: RequestFailureOptions = {}): Promise<Response> {
    const target = new URL(path, window.location.origin);
    if (target.origin !== window.location.origin) {
      throw new Error("cross_origin_api_mutation");
    }
    if (!csrfToken) throw new Error("csrf_unavailable");

    const method = init.method ?? "POST";
    validateJSONRequest(method, path, init);
    let response: Response;
    try {
      response = await requestWithSession(path, init, csrfToken);
    } catch (error) {
      if (!init.signal?.aborted && !options.locallyHandledCodes?.includes("network_request_failed")) notifyNetworkFailure(method, path);
      throw error;
    }
    if (!response.ok) {
      const problem = await readProblem(response.clone());
      if (!options.locallyHandledCodes?.includes(problem?.code ?? "request_failed")) {
        notifyResponseFailure(response, problem, { method, path });
      }
    }
    return response;
  },
  async mutate<T>(path: string, init: RequestInit, options: MutationOptions = {}): Promise<T> {
    const method = init.method ?? "POST";
    const response = await this.send(path, init, options);
    if (!response.ok && !(await isDeclaredRefusal(response, options))) throw await failure(response, { method, path }, options);
    if (response.status === 204) {
      return validateAPIResponse<T>(method, apiPath(path), { status: response.status, body: undefined });
    }
    return validatedJSON<T>(response, method, path);
  },
};
