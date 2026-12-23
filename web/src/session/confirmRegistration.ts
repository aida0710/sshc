import { apiClient } from "../api/client";
import { storageFailureCodes } from "../api/storageFailures";
import { loadBrowserToken } from "./bootstrap";

// ブラウザは localStorage への書き込みをまとめ、遅れてディスクに書く。Chromium は1時間に60回までに抑えるので、
// 書き込みが続いたあとでは1分ほどかかる。
const localStorageSettledMs = 60_000;

let cancelPending: (() => void) | null = null;

// confirmRegistrationOnceSaved は、入り直して受け取った登録のトークン（browserToken）を、ブラウザがディスクに書いた
// ころに、保存し終えたとエンジンに伝える。エンジンは、それまで前のトークンでも入れるようにしている。伝える前にブラウザが
// 落ちたときに、前のトークンで入り直せるようにするためである。ページを閉じるときは、ブラウザが書き終えられるので
// すぐに伝える。
export function confirmRegistrationOnceSaved(browserToken: string): void {
  cancelPending?.();
  const confirm = () => {
    cancelPending?.();
    // ほかのタブが入り直してトークンを替えていれば、そのタブが伝える。
    if (loadBrowserToken() !== browserToken) return;
    void apiClient.mutate("/api/v1/session/confirm-registration", {
      method: "POST",
      headers: { "X-SSHC-Browser": browserToken },
      // ページを閉じたあとも送り終えるため。
      keepalive: true,
    }, {
      // 伝わらなくても、次に入り直したときに同じことが分かる。ユーザーができることは無いので、知らせない。
      locallyHandledCodes: ["network_request_failed", "browser_registration_failed", ...storageFailureCodes("browser_registration")],
    }).catch(() => undefined);
  };
  const timer = window.setTimeout(confirm, localStorageSettledMs);
  window.addEventListener("pagehide", confirm);
  cancelPending = () => {
    cancelPending = null;
    window.clearTimeout(timer);
    window.removeEventListener("pagehide", confirm);
  };
}
