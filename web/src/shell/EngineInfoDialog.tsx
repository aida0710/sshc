import { dialogHeading } from "../ui/form";
import { useId, useMemo, useRef, useState, type RefObject } from "react";
import type { RemoteEngineAction, RemoteEngineStatus } from "../api/remoteEngines";
import { runTargetTerminalSessionsApi, type TerminalSessionsApi } from "../api/terminalSessions";
import { useTranslate, type Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import type { RunTargetsState } from "../terminal/useRunTargets";
import { useEngineInfo } from "../terminal/useEngineInfo";
import { isThisMachineOlder, type CompatibilitySides } from "../terminal/runTargetCompatibility";
import { RunTargetCompatibilityChange } from "../terminal/RunTargetCompatibilityChange";
import { EngineEndingSessionsList } from "../terminal/EndingSessionsList";
import { CommandOutput } from "../ui/CommandOutput";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { ModalShell } from "../ui/ModalShell";
import { Button, Notice } from "../ui/surface";
import { RunTargetProblemNotice } from "../terminal/RunTargetProblemNotice";
import { ActionArea } from "../ui/ActionArea";

// engineActions are listed in the order the dialog offers them.
const engineActions: RemoteEngineAction[] = ["update", "restart", "stop"];

// actionLabels name each action: its button, the button while it runs, the
// confirmation heading and the line once the host's sshc succeeded.
const actionLabels: Record<RemoteEngineAction, { button: MessageKey; busy: MessageKey; confirm: MessageKey; done: MessageKey }> = {
  update: { button: "engineInfo.update", busy: "busy.updating", confirm: "engineInfo.confirmUpdate", done: "engineInfo.updated" },
  restart: { button: "engineInfo.restart", busy: "busy.restarting", confirm: "engineInfo.confirmRestart", done: "engineInfo.restarted" },
  stop: { button: "engineInfo.stop", busy: "busy.stopping", confirm: "engineInfo.confirmStop", done: "engineInfo.stopped" },
};

// EngineInfoDialog shows a run-target engine's version, Vault and sessions,
// and stops, restarts or updates it. Each action stops every terminal on that
// engine, so it is confirmed first.
export function EngineInfoDialog({
  alias,
  targets,
  onClose,
  returnFocusRef,
  terminalSessionsOf = runTargetTerminalSessionsApi,
}: {
  alias: string;
  targets: RunTargetsState;
  onClose: () => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  // terminalSessionsOf reads the sessions on the run target that the
  // confirmation lists.
  terminalSessionsOf?: (alias: string) => Pick<TerminalSessionsApi, "terminalSessions">;
}) {
  const t = useTranslate();
  const headingId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const info = useEngineInfo({
    alias, api: targets.api, translate: t, vaultRevision: targets.vaultUnlock.revision,
  });
  const [confirming, setConfirming] = useState<RemoteEngineAction | null>(null);
  const sessions = useMemo(() => terminalSessionsOf(alias), [terminalSessionsOf, alias]);
  const busy = info.running !== null;
  // 古いのがこのマシンなら、接続先を更新しても使えるようにならないので、更新を主のボタンにしない。
  const thisMachineOlder = isThisMachineOlder(info.compatibility);

  return (
    <>
      <ModalShell
        labelledBy={headingId}
        onDismiss={onClose}
        dismissible={!busy}
        initialFocusRef={closeRef}
        {...(returnFocusRef === undefined ? {} : { returnFocusRef })}
        panelClassName="flex w-full max-w-md flex-col gap-3 p-4"
      >
        <h2 id={headingId} className={dialogHeading}>
          {t("engineInfo.heading", { alias })}
        </h2>
        {info.status === null && info.remoteVersion === null ? null : (
          <EngineFacts status={info.status} remoteVersion={info.remoteVersion} localVersion={targets.localVersion} t={t} onUnlock={busy ? undefined : () => targets.vaultUnlock.ask(alias)} />
        )}
        {info.remoteVersion === null ? null : (
          <Notice tone="danger" compact>{t(incompatibleNoticeKey(info.compatibility), { alias })}</Notice>
        )}
        {info.problem === null ? null : <RunTargetProblemNotice problem={{ ...info.problem, alias }} showAlias={false} />}
        <div className="flex flex-wrap gap-2">
          {engineActions.map((action) => (
            <Button key={action} kind={action === "update" && !thisMachineOlder ? "primary" : action === "stop" ? "danger" : "secondary"} busy={info.running === action} busyLabel={t(actionLabels[action].busy)} disabled={busy} onClick={() => setConfirming(action)}>
              {t(actionLabels[action].button)}
            </Button>
          ))}
        </div>
        {info.actionProblem === null ? null : <RunTargetProblemNotice problem={{ ...info.actionProblem, alias }} showAlias={false} />}
        {info.lastResult === null ? null : (
          <Notice tone={info.lastResult.succeeded ? "success" : "danger"} compact>
            {info.lastResult.succeeded ? t(actionLabels[info.lastResult.action].done) : t("engineInfo.actionFailed")}
          </Notice>
        )}
        <CommandOutput output={info.output} label={t("engineInfo.output")} />
        <ActionArea placement="inline">
          <Button ref={closeRef} disabled={busy} onClick={onClose}>{t("engineInfo.close")}</Button>
        </ActionArea>
      </ModalShell>
      {confirming === null ? null : (
        <ConfirmDialog
          id={`${headingId}-confirm`}
          heading={t(actionLabels[confirming].confirm, { alias })}
          body={(
            <>
              <p className="text-sm text-ink-muted">{confirmBody(t, confirming, info.status)}</p>
              {confirming !== "update" ? null : (
                <div className="text-sm text-ink-muted">
                  <RunTargetCompatibilityChange target={null} side={{ kind: "remote", alias, sides: info.compatibility }} />
                </div>
              )}
              <EngineEndingSessionsList api={sessions} />
            </>
          )}
          confirmLabel={t(actionLabels[confirming].button)}
          busyLabel={null}
          cancelLabel={t("engineInfo.cancel")}
          confirmKind={confirming === "stop" ? "danger" : "primary"}
          onConfirm={() => {
            const action = confirming;
            // The dialog closes first; progress and failure show in the
            // information dialog behind it, which stays open.
            setConfirming(null);
            void info.run(action);
          }}
          onCancel={() => setConfirming(null)}
        />
      )}
    </>
  );
}

// incompatibleNoticeKey は、互換でない sshc への知らせ。どちらが古いかが分かれば、更新するほうを言う。
function incompatibleNoticeKey(sides: CompatibilitySides | null): MessageKey {
  if (sides === null) return "engineInfo.incompatible";
  return isThisMachineOlder(sides) ? "engineInfo.thisMachineOlder" : "engineInfo.remoteOlder";
}

function EngineFacts({
  status,
  remoteVersion,
  localVersion,
  t,
  onUnlock,
}: {
  status: RemoteEngineStatus | null;
  remoteVersion: string | null;
  localVersion: string;
  t: Translate;
  onUnlock: (() => void) | undefined;
}) {
  const version = status?.version ?? remoteVersion;
  // A different version still connects while the run-target compatibility
  // matches, so only a refused engine shows the difference as a problem.
  const differenceTone = status === null ? "text-danger" : "text-ink-faint";
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-ink-faint">{t("engineInfo.version")}</dt>
      <dd className="font-mono text-ink">
        {version}
        {version === localVersion ? null : <span className={`ml-2 text-xs ${differenceTone}`}>{t("engineInfo.versionDiffers", { local: localVersion })}</span>}
      </dd>
      {status === null ? null : <EngineStatusFacts status={status} t={t} onUnlock={onUnlock} />}
    </dl>
  );
}

function EngineStatusFacts({ status, t, onUnlock }: {
  status: RemoteEngineStatus;
  t: Translate;
  onUnlock: (() => void) | undefined;
}) {
  const locked = status.vault && !status.unlocked;
  const vault = !status.vault ? t("engineInfo.vaultNone") : status.unlocked ? t("engineInfo.vaultUnlocked") : t("engineInfo.vaultLocked");
  return (
    <>
      <dt className="text-ink-faint">{t("engineInfo.vault")}</dt>
      <dd className="flex items-center gap-2 text-ink">
        {vault}
        {locked && onUnlock !== undefined ? (
          <button type="button" onClick={onUnlock} className="text-xs text-accent underline-offset-2 hover:underline">
            {t("runTarget.unlockOpen")}
          </button>
        ) : null}
      </dd>
      <dt className="text-ink-faint">{t("engineInfo.sessions")}</dt>
      <dd className="text-ink">{t("engineInfo.sessionCount", { count: String(status.sessions) })}</dd>
    </>
  );
}

// confirmBody says what the action ends: every session, and for a restart or
// an update (which restarts the service), the unlocked Vault.
function confirmBody(t: Translate, action: RemoteEngineAction, status: RemoteEngineStatus | null): string {
  const sessions = status === null
    ? t("engineInfo.stopsSessionsUnknown")
    : status.sessions === 0
      ? t("engineInfo.noSessions", { alias: status.alias })
      : t("engineInfo.stopsSessions", { alias: status.alias, count: String(status.sessions) });
  const locksVault = action !== "stop" && (status === null || (status.vault && !status.passwordless));
  return locksVault ? `${sessions} ${t("engineInfo.locksVault")}` : sessions;
}
