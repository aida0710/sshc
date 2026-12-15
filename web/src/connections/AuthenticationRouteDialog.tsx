import { useRef } from "react";
import type { AuthenticationRouteChange, AuthenticationRouteChanges } from "../api/config";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { ActionArea } from "../ui/ActionArea";
import { dialogHeading, hintText } from "../ui/form";
import { ModalShell } from "../ui/ModalShell";
import { Button } from "../ui/surface";
import type { AuthenticationRouteAnswer } from "./confirmAuthenticationRoutes";

const useLabels: Record<AuthenticationRouteChange["uses"][number], MessageKey> = {
  password: "routeConfirm.password",
  totp: "routeConfirm.totp",
  startup_snippet: "routeConfirm.startupSnippet",
};

const routeSeparator = " › ";

const headingId = "authentication-route-confirmation";

// AuthenticationRouteDialog は、保存すると行き先が変わる接続先を並べ、保存済みのパスワードなどを新しい行き先でも
// 使うかを尋ねる。行き先を見ないで答えられないように、接続先ごとに前と後を出す。
export function AuthenticationRouteDialog({ changes, onAnswer }: {
  changes: AuthenticationRouteChanges;
  // null は、保存の取り消し。
  onAnswer: (answer: AuthenticationRouteAnswer | null) => void;
}) {
  const t = useTranslate();
  const cancelRef = useRef<HTMLButtonElement>(null);
  return (
    <ModalShell
      labelledBy={headingId}
      describedBy={`${headingId}-body`}
      onDismiss={() => onAnswer(null)}
      initialFocusRef={cancelRef}
      panelClassName="flex max-h-full w-full max-w-lg flex-col gap-3 p-4"
    >
      <h2 id={headingId} className={dialogHeading}>{t("routeConfirm.heading", { count: changes.connections.length })}</h2>
      <p id={`${headingId}-body`} className="text-sm text-ink-muted">{t("routeConfirm.body")}</p>
      <ul className="flex min-h-0 flex-col overflow-y-auto border-y border-line">
        {changes.connections.map((change) => <ChangedRoute key={change.alias} change={change} />)}
      </ul>
      <p className={hintText}>{t("routeConfirm.stopHint")}</p>
      <ActionArea placement="inline">
        <Button ref={cancelRef} onClick={() => onAnswer(null)}>{t("routeConfirm.cancel")}</Button>
        <Button onClick={() => onAnswer("stop")}>{t("routeConfirm.stop")}</Button>
        <Button kind="primary" onClick={() => onAnswer("keep")}>{t("routeConfirm.keep")}</Button>
      </ActionArea>
    </ModalShell>
  );
}

function ChangedRoute({ change }: { change: AuthenticationRouteChange }) {
  const t = useTranslate();
  const before = change.before.join(routeSeparator);
  const after = change.after.join(routeSeparator);
  return (
    <li className="flex flex-col gap-1 border-t border-line py-2 first:border-t-0">
      <span className="flex flex-wrap items-baseline gap-x-3">
        <span className="font-name text-ui font-medium text-ink">{change.alias}</span>
        <span className="text-xs text-ink-muted">{change.uses.map((use) => t(useLabels[use])).join(t("routeConfirm.useSeparator"))}</span>
      </span>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
        {before === after ? null : (
          <>
            <dt className="text-ink-faint">{t("routeConfirm.before")}</dt>
            <dd className="break-all font-mono text-ink-faint">{before}</dd>
          </>
        )}
        <dt className="text-ink-muted">{t("routeConfirm.after")}</dt>
        <dd className="break-all font-mono text-ink">{after}</dd>
      </dl>
      {before === after ? <p className={hintText}>{t("routeConfirm.sameAddress")}</p> : null}
    </li>
  );
}
