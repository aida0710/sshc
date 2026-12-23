import { apiClient, failureCode } from "../api/client";
import { isRegistrationFailure } from "../api/storageFailures";
import { forgetAllComposerDrafts } from "../terminal/composerDrafts";
import { clearBrowserToken, clearSessionCSRF, loadBrowserToken } from "./bootstrap";

// signOut ends this browser's session on the engine and forgets its
// registration, then drops what this page kept. The caller reloads: with
// nothing to recover from, the app shows how to enter again.
//
// エンジンに登録だけが残ったときも、このブラウザはサインアウトしている。このページが持っていたものを捨て、理由は
// セッションが終わった画面が伝える。失敗を投げるのは、呼び出し側がその画面を読み込み直しで消さないようにするためである。
export async function signOut(): Promise<void> {
  const browserToken = loadBrowserToken();
  try {
    await apiClient.mutate("/api/v1/session/sign-out", {
      method: "POST",
      headers: browserToken === "" ? {} : { "X-SSHC-Browser": browserToken },
    });
  } catch (error) {
    const code = failureCode(error);
    if (isRegistrationFailure(code)) {
      clearBrowserToken();
      apiClient.leaveWithRegistrationKept(code);
    }
    throw error;
  }
  clearBrowserToken();
  clearSessionCSRF();
  forgetAllComposerDrafts();
}
