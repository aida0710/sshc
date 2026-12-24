import type { MouseEvent, ReactNode } from "react";
import { runsInAndroidApp } from "../android/native";
import type { RequestFailureDiagnostic } from "../api/client";
import { storageFailureReason } from "../api/storageFailures";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { sectionPath } from "../routing/sectionRoute";
import { secondaryAction } from "../ui/form";
import { EntryScreen } from "../ui/EntryScreen";
import { Icon } from "../ui/icons";
import { PageBoard } from "../ui/PageBoard";
import { withStorageReason } from "../ui/storageFailureMessage";
import { WorkingMark } from "../ui/WorkingMark";
import { Button, Notice } from "../ui/surface";
import { ErrorDiagnosticNotice } from "./ErrorDiagnosticNotice";
import { useSignInWithPastedURL } from "./useSignInWithPastedURL";

function reloadHere() {
  window.location.replace(window.location.pathname + window.location.search);
}

// signInURLRefusals は、開いたサインイン用のURLが使えなかった理由の文である。URLは一度しか使えず、新しいものを発行すると
// 前のものは無効になるので、同じURLを開き直しても入れない。
const signInURLRefusals: ReadonlyMap<string, MessageKey> = new Map([
  ["bootstrap_expired", "shell.signInURLExpired"],
  ["bootstrap_used", "shell.signInURLInvalid"],
  ["invalid_bootstrap", "shell.signInURLInvalid"],
  ["invalid_bootstrap_fragment", "shell.signInURLIncomplete"],
]);

function SignInURLRefusedScreen({ reason }: { reason: MessageKey }) {
  const t = useTranslate();
  return (
    <EntryScreen heading={t("shell.title")} description={<Notice tone="danger">{t(reason)}</Notice>}>
      <div className="flex flex-col gap-3.5">
        <p className="text-ui leading-5 text-ink">{t("shell.signInURLRenew")}</p>
        {/* oxlint-disable-next-line sshc/no-literal-ui-text -- ターミナルで打つコマンドで、どの言語でも同じ */}
        <CommandBlock>$ sshc open</CommandBlock>
      </div>
    </EntryScreen>
  );
}

// The engine could not be reached or refused the browser: nothing else is
// usable, so the page is the error and a way to try again.
export function BootstrapErrorScreen({ failure, requestFailure, version, onCloseFailure }: {
  failure: string;
  requestFailure: RequestFailureDiagnostic | null;
  version: string;
  onCloseFailure: () => void;
}) {
  const t = useTranslate();
  useSignInWithPastedURL();
  // Android のアプリは自分で画面を開くので、使う人が開き直すURLは無い。
  const refusedURL = runsInAndroidApp() ? undefined : signInURLRefusals.get(failure);
  if (refusedURL !== undefined) return <SignInURLRefusedScreen reason={refusedURL} />;
  // エンジンが保存できないときは、ターミナルから登録し直しても直らない。
  const explanation = storageFailureReason(failure) === null
    ? t("shell.bootstrapFailed")
    : withStorageReason(t, t("shell.signInRefused"), failure);
  return (
    <EntryScreen heading={t("shell.title")} description={<Notice tone="danger">{explanation}</Notice>}>
      <div className="flex flex-col gap-3.5">
        {requestFailure === null ? null : (
          <ErrorDiagnosticNotice diagnostic={requestFailure} version={version} onClose={onCloseFailure} />
        )}
        {failure === "" ? null : <CommandBlock>{failure}</CommandBlock>}
        <Button kind="primary" className="h-[38px] w-full text-sm" onClick={reloadHere}>
          {t("shell.bootstrapRetry")}
        </Button>
      </div>
    </EntryScreen>
  );
}

// SessionEndedScreen は、このブラウザの登録がエンジンに受け入れられず（サインアウトした、ほかからサインアウトされた、
// 長く使わなかった）、自動で入り直せなかったときの画面である。ターミナルで sshc を実行すると登録し直せる。読み込み直しは、
// ほかのタブがサインインしたあとに効く。
//
// keptRegistration は、サインアウトで登録を消せなかった理由の code である。消せていれば空である。
export function SessionEndedScreen({ keptRegistration }: { keptRegistration: string }) {
  const t = useTranslate();
  useSignInWithPastedURL();
  const description = keptRegistration === "" ? <p role="alert">{t("shell.sessionEnded")}</p> : (
    <div role="alert" className="flex flex-col gap-2">
      <p>{withStorageReason(t, t("shell.registrationKept"), keptRegistration)}</p>
      <p>{t("shell.registrationKeptRemoval")}</p>
    </div>
  );
  return (
    <EntryScreen heading={t("shell.sessionEndedHeading")} description={description}>
      <div className="flex flex-col gap-3.5">
        {/* oxlint-disable-next-line sshc/no-literal-ui-text -- ターミナルで打つコマンドで、どの言語でも同じ */}
        {runsInAndroidApp() ? null : <CommandBlock>$ sshc</CommandBlock>}
        <Button kind="primary" className="h-[38px] w-full text-sm" onClick={reloadHere}>
          {t("shell.sessionReload")}
        </Button>
      </div>
    </EntryScreen>
  );
}

// CommandBlock shows a command or a raw failure in the monospace well of the design.
function CommandBlock({ children }: { children: ReactNode }) {
  return (
    <code className="block max-w-full overflow-x-auto rounded-md border border-line bg-well px-3 py-2 font-mono text-xs text-ink">
      {children}
    </code>
  );
}

// VaultRecheckMark is on screen while the vault's state is being confirmed after a foreground return. The app stays
// readable behind it, so that a person who came back to read it can, and only takes no input, so that nothing is typed
// into a screen about to lock. The mark says why taps do nothing. A check that answers at once draws nothing
// (sshc-slow-status).
export function VaultRecheckMark() {
  const t = useTranslate();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-14 z-fallback flex justify-center px-4 mobile-layout:top-below-phone-top-bar">
      {/* loading-line-exempt: 区画の中ではなく、画面の上に浮かべて出す知らせなので、バッジの形にする。 */}
      <p role="status" className="sshc-slow-status flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1.5 text-xs text-ink-muted shadow-card">
        <WorkingMark />
        {t("shell.vaultChecking")}
      </p>
    </div>
  );
}

// VaultRecheckOverlay covers the app once that check has failed. The vault has not been confirmed open then, and the
// engine may stay out of reach for long, so what is protected stays hidden until a retry succeeds.
export function VaultRecheckOverlay() {
  const t = useTranslate();
  return (
    <div className="fixed inset-0 z-fallback">
      <EntryScreen heading={t("shell.title")} description={<p role="status">{t("shell.vaultCheckRetrying")}</p>}>
        <WorkingMark className="size-5 self-center" />
      </EntryScreen>
    </div>
  );
}

export function NotFoundSection({ pathname, onGoHome }: {
  pathname: string;
  onGoHome: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  const t = useTranslate();
  return (
    <div className="h-full overflow-y-auto">
      <PageBoard labelledBy="not-found-heading" className="grid place-items-center">
        <div className="flex max-w-md flex-col items-center gap-1.5 text-center">
          <span aria-hidden="true" className="mb-2 grid size-11 place-items-center rounded-lg bg-well text-ink-muted">
            <Icon name="pageNotFound" className="size-[22px]" />
          </span>
          <h2 id="not-found-heading" className="text-lg font-semibold text-ink">{t("shell.pageNotFound")}</h2>
          <p className="text-ui text-ink-muted">{t("shell.pageNotFoundDescription")}</p>
          <code className="mt-2.5 rounded-md border border-line bg-well px-3 py-2 font-mono text-xs text-ink">{pathname}</code>
          <a href={sectionPath("Home")} onClick={onGoHome} className={`${secondaryAction} mt-2.5 inline-flex min-h-11 items-center gap-1.5 md:min-h-0`}>
            <Icon name="home" className="size-4" />
            {t("shell.goHome")}
          </a>
        </div>
      </PageBoard>
    </div>
  );
}
