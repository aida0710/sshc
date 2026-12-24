import type { components } from "../api/schema";
import { validateOpenAPISchema } from "../api/validators.generated";
import { localStorageKeys, sessionStorageKeys } from "../ui/browserStorageKeys";

type BootstrapResponse = components["schemas"]["BootstrapResponse"];
type Problem = components["schemas"]["Problem"];

export type SessionState = Readonly<{
  csrfToken: string;
  // registrationFailure は、入れたが、このブラウザを登録できなかったときの理由の code である。
  registrationFailure?: string;
  // replacedRegistration は、入り直して受け取り、このブラウザに保存した登録のトークンである。ディスクに書き終えたころに、
  // エンジンに伝える（confirmRegistration.ts）。
  replacedRegistration?: string;
}>;

// The engine mints the bootstrap, CSRF, and browser registration tokens the
// same way (token in internal/session/manager.go, and internal/browserauth
// for the registration): 32 random bytes in unpadded base64url, which is
// always 43 characters. One shape check covers all three; only the engine
// decides whether a token is valid.
const engineTokenLength = 43;
const engineTokenPattern = new RegExp(`^[A-Za-z0-9_-]{${engineTokenLength}}$`);

function isWellFormedToken(value: unknown): value is string {
  return typeof value === "string" && engineTokenPattern.test(value);
}

function loadSessionCSRF(storage: Pick<Storage, "getItem" | "removeItem"> = window.sessionStorage): string {
  try {
    const value = storage.getItem(sessionStorageKeys.sessionCSRF);
    if (isWellFormedToken(value)) return value;
    if (value !== null) storage.removeItem(sessionStorageKeys.sessionCSRF);
  } catch {
    // Storage can be disabled. The current page can still use its in-memory token,
    // but a reload must return through the one-time bootstrap path.
  }
  return "";
}

function storeSessionCSRF(
  value: string,
  storage: Pick<Storage, "setItem"> = window.sessionStorage,
): void {
  if (!isWellFormedToken(value)) return;
  try {
    storage.setItem(sessionStorageKeys.sessionCSRF, value);
  } catch {
    // See loadSessionCSRF: failure only removes reload continuity.
  }
}

export function clearSessionCSRF(storage: Pick<Storage, "removeItem"> = window.sessionStorage): void {
  try {
    storage.removeItem(sessionStorageKeys.sessionCSRF);
  } catch {
    // There is no persisted token to clear when storage is unavailable.
  }
}

export function loadBrowserToken(storage: Pick<Storage, "getItem" | "removeItem"> = window.localStorage): string {
  try {
    const value = storage.getItem(localStorageKeys.browserRegistration);
    if (isWellFormedToken(value)) return value;
    if (value !== null) storage.removeItem(localStorageKeys.browserRegistration);
  } catch {
    // A browser with disabled local storage can still enter through `sshc open`,
    // but cannot recover a session after an engine restart.
  }
  return "";
}

function storeBrowserToken(value: string, storage: Pick<Storage, "setItem"> = window.localStorage): void {
  if (!isWellFormedToken(value)) return;
  try {
    storage.setItem(localStorageKeys.browserRegistration, value);
  } catch {
    // The one-time session remains usable even if persistent enrolment is blocked.
  }
}

export function clearBrowserToken(storage: Pick<Storage, "removeItem"> = window.localStorage): void {
  try {
    storage.removeItem(localStorageKeys.browserRegistration);
  } catch {
    // Nothing persisted, nothing to clear.
  }
}

function isBootstrapResponse(value: unknown): value is BootstrapResponse {
  try {
    validateOpenAPISchema<BootstrapResponse>("BootstrapResponse", value);
    return true;
  } catch {
    return false;
  }
}

// adoptSession keeps the tokens the engine answered a bootstrap, renewal, or
// recovery with, and returns the session they open. Every answer carries a new
// CSRF token. Bootstrap and recovery also issue a browser registration, and a
// recovery rotates it: the old one stops working shortly after, so the
// replacement is stored before anything else runs.
async function adoptSession(response: Response): Promise<SessionState> {
  const payload: unknown = await response.json();
  if (!isBootstrapResponse(payload)) throw new Error("invalid_bootstrap_response");
  if (payload.browserToken !== undefined) storeBrowserToken(payload.browserToken);
  storeSessionCSRF(payload.csrfToken);
  return {
    csrfToken: payload.csrfToken,
    ...(payload.registrationFailure === undefined ? {} : { registrationFailure: payload.registrationFailure }),
  };
}

// refusalCode は、エンジンが断った理由の code を読む。読めなければ otherwise を返す。
async function refusalCode(response: Response, otherwise: string): Promise<string> {
  try {
    return validateOpenAPISchema<Problem>("Problem", await response.json()).code;
  } catch {
    return otherwise;
  }
}

// sessionExpired は、ブラウザの登録で入り直せないことを表す。
export const sessionExpired = "session_expired";

// 5xx は、エンジンが登録を断ったのではなく処理に失敗したことを表す。登録は有効なままなので、失敗の理由を見せる。
const firstEngineFailureStatus = 500;

const recoveryLockName = "sshc.session.recovery";

// inTurnAcrossTabs は、このブラウザのほかのタブと順番に recover を実行する。タブは同じ cookie を使うので、同時に入り直すと
// 別々のセッションを受け取り、cookie を上書きされた側がすぐにまた断られる。順番にすれば、あとのタブは先のタブの
// セッションに加わる。
async function inTurnAcrossTabs(recover: () => Promise<SessionState>): Promise<SessionState> {
  // navigator.locks は、古いブラウザには無い。そのときは順番を守らずに入り直す。
  const locks = (navigator as { locks?: LockManager }).locks;
  return locks === undefined ? recover() : locks.request(recoveryLockName, recover);
}

// recoverSession は、ブラウザの登録で入り直す。登録が無いか断られたときは、session_expired を投げる。
export function recoverSession(fetcher: typeof fetch): Promise<SessionState> {
  return inTurnAcrossTabs(() => recoverWithRegistration(fetcher));
}

async function recoverWithRegistration(fetcher: typeof fetch): Promise<SessionState> {
  const browserToken = loadBrowserToken();
  if (browserToken === "") throw new Error(sessionExpired);
  const recovered = await fetcher("/api/v1/session/recover", {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-SSHC-Browser": browserToken },
  });
  if (!recovered.ok) {
    // The engine refused the registration: it was rotated elsewhere, expired, or
    // revoked. Keeping it would only repeat the refusal on every reload.
    if (recovered.status === 401) clearBrowserToken();
    throw new Error(recovered.status >= firstEngineFailureStatus ? await refusalCode(recovered, "recover_failed") : sessionExpired);
  }
  const session = await adoptSession(recovered);
  const replacement = loadBrowserToken();
  // 何も保存できないブラウザは前のトークンを持ったままなので、前のものを使い続けられるようにしておく。
  return replacement === "" || replacement === browserToken ? session : { ...session, replacedRegistration: replacement };
}

// renewSession は、このタブが保存した CSRF のトークンでセッションを更新する。断られたら保存したトークンを消して
// null を返す。呼び出し側は、ブラウザの登録でセッションを取り戻す（recoverSession）。
async function renewSession(fetcher: typeof fetch, csrfToken: string): Promise<SessionState | null> {
  const renewed = await fetcher("/api/v1/session/renew", {
    method: "POST",
    credentials: "same-origin",
    headers: { "X-SSHC-CSRF": csrfToken },
  });
  if (!renewed.ok) {
    clearSessionCSRF();
    return null;
  }
  try {
    return await adoptSession(renewed);
  } catch (error) {
    clearSessionCSRF();
    throw error;
  }
}

// bootstrapTokenIn は、サインイン用のURLの # から後ろにあるトークンを返す。無ければ空である。
export function bootstrapTokenIn(location: Pick<Location, "hash">): string {
  return new URLSearchParams(location.hash.replace(/^#/, "")).get("bootstrap") ?? "";
}

export async function bootstrapSession(
  location: Pick<Location, "hash" | "pathname" | "search">,
  history: Pick<History, "replaceState">,
  fetcher: typeof fetch,
): Promise<SessionState> {
  const bootstrap = bootstrapTokenIn(location);

  if (bootstrap === "") {
    const current = loadSessionCSRF();
    const renewed = current === "" ? null : await renewSession(fetcher, current);
    return renewed ?? recoverSession(fetcher);
  }

  if (!isWellFormedToken(bootstrap)) {
    throw new Error("invalid_bootstrap_fragment");
  }

  history.replaceState(null, "", `${location.pathname}${location.search}`);
  const headers: Record<string, string> = { "X-SSHC-Bootstrap": bootstrap };
  const browserToken = loadBrowserToken();
  if (browserToken !== "") headers["X-SSHC-Browser"] = browserToken;
  const response = await fetcher("/api/v1/session/bootstrap", {
    method: "POST",
    credentials: "same-origin",
    headers,
  });
  if (!response.ok) {
    // A bootstrap link is single-use, so a reopened one (browser history, a
    // second click) is rejected. A browser this engine already registered can
    // still come in through its registration instead of a hard error.
    if ((response.status === 401 || response.status === 409) && loadBrowserToken() !== "") {
      return recoverSession(fetcher);
    }
    throw new Error(await refusalCode(response, "bootstrap_rejected"));
  }
  return adoptSession(response);
}
