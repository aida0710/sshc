import type { HealthResponse, SessionReentry } from "../api/client";
import { recoverSession, sessionExpired, type SessionState } from "./bootstrap";
import { confirmRegistrationOnceSaved } from "./confirmRegistration";

type OpenedPage = Readonly<{
  // openedVersion は、このページを読み込んだときのエンジンのバージョンである。まだ分からなければ空。
  openedVersion: string;
  health: () => Promise<HealthResponse>;
}>;

// reenterSession は、開いているページのセッションが切れたとき（エンジンの再起動、期限切れ）に、ブラウザの登録で入り直す。
// エンジンに届かないときは、セッションを終わらせずに失敗を投げる。次の要求が、また入り直しを試す。
export async function reenterSession({ openedVersion, health }: OpenedPage): Promise<SessionReentry> {
  let session: SessionState;
  try {
    session = await recoverSession(window.fetch.bind(window));
  } catch (error) {
    // fetch は、相手に届かなかったときに TypeError を投げる。
    if (error instanceof TypeError || !(error instanceof Error)) throw error;
    return { ending: error.message === sessionExpired ? {} : { reentryFailure: error.message } };
  }
  if (session.replacedRegistration !== undefined) confirmRegistrationOnceSaved(session.replacedRegistration);
  if (openedVersion !== "" && await runsAnotherVersion(openedVersion, health)) {
    // 更新で替わったエンジンには、前のバージョンの画面の要求が合わないことがある。
    window.location.reload();
  }
  return { csrfToken: session.csrfToken };
}

async function runsAnotherVersion(openedVersion: string, health: OpenedPage["health"]): Promise<boolean> {
  try {
    return (await health()).version !== openedVersion;
  } catch {
    return false;
  }
}
