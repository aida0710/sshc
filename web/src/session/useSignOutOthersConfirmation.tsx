import { useState } from "react";
import { failureCode } from "../api/client";
import { useLanguage } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { withStorageReason } from "../ui/storageFailureMessage";
import { useAsyncOperation } from "../ui/useAsyncOperation";
import { useToast } from "../ui/useToast";
import { signOutOthers } from "./signOutOthers";

// useSignOutOthersConfirmation は、確かめてから、このブラウザのほかのブラウザをサインアウトさせる。
// このブラウザは残るので、終わったことはトーストで知らせる。呼び出し側が、始めるボタンを描き、
// 返したダイアログと失敗の文を置く。
export function useSignOutOthersConfirmation() {
  const { t } = useLanguage();
  const showToast = useToast();
  const [confirming, setConfirming] = useState(false);
  const signingOut = useAsyncOperation();

  async function signOthersOut() {
    setConfirming(false);
    const done = await signingOut.run(signOutOthers, {
      describe: (error) => withStorageReason(t, t("menu.signOutOthersFailed"), failureCode(error)),
    });
    if (done) showToast(t("menu.signOutOthersDone"));
  }

  const confirmation = confirming ? (
    <ConfirmDialog
      id="sign-out-others-heading"
      heading={t("menu.signOutOthersConfirmHeading")}
      body={<p className="text-sm text-ink-muted">{t("menu.signOutOthersConfirmBody")}</p>}
      confirmLabel={t("menu.signOutOthersConfirm")}
      busyLabel={null}
      cancelLabel={t("menu.signOutCancel")}
      onCancel={() => setConfirming(false)}
      onConfirm={() => void signOthersOut()}
    />
  ) : null;

  return {
    requestSignOutOthers: () => setConfirming(true),
    busy: signingOut.busy,
    error: signingOut.error,
    dismissError: signingOut.clearError,
    confirmation,
  };
}
