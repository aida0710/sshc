import { apiClient } from "../api/client";
import { storageFailureCodes } from "../api/storageFailures";
import { loadBrowserToken } from "./bootstrap";

// signOutOthers は、このブラウザのほかのブラウザをすべてサインアウトさせる。登録トークンを添えるので、
// このブラウザのセッションと登録は残る。
export async function signOutOthers(): Promise<void> {
  const browserToken = loadBrowserToken();
  await apiClient.mutate("/api/v1/session/sign-out-others", {
    method: "POST",
    headers: browserToken === "" ? {} : { "X-SSHC-Browser": browserToken },
  }, { locallyHandledCodes: storageFailureCodes("browser_registration") });
}
