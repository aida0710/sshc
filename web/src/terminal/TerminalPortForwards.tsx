import { useEffect, useState } from "react";
import { configApi } from "../api/config";
import { terminalSessionsApi, type TerminalForward, type TerminalSession, type TerminalSessionsApi } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { forwardDirective, validForwardDestination, validForwardPort, type PortForwardKind } from "../forwarding/portForwarding";
import { describeForwardFailure, describeForwardProblem, specificForwardProblem } from "./forwardProblem";
import { savedConnectionOf, terminalSubtitle } from "./terminalPresentation";
import { ForwardRoute } from "../forwarding/ForwardRoute";
import { CopyButton } from "../ui/CopyButton";
import { CheckboxField, control, Field, hintText, sectionHeading } from "../ui/form";
import { Button, Card, Notice } from "../ui/surface";
import { ModalShell } from "../ui/ModalShell";
import { useToast } from "../ui/useToast";
import { asciiTextEntry, hasOnScreenKeyboard } from "../ui/softKeyboard";
import { ActionArea } from "../ui/ActionArea";
import { useInputLostOnLock } from "../routing/useDraftAcrossLock";

type ForwardApi = Pick<TerminalSessionsApi, "startTerminalForward" | "retryTerminalForward" | "stopTerminalForward">;
type SaveApi = Pick<typeof configApi, "overview" | "host" | "save">;

export function TerminalPortForwards({
  session,
  api = terminalSessionsApi,
  saveApi = configApi,
  isRunTargetSession = false,
  onChanged,
  onClose,
}: {
  session: TerminalSession;
  api?: ForwardApi;
  // isRunTargetSession is true for a session opened on a run target. Its forwards are temporary only, because
  // the session uses the run target's SSH config.
  isRunTargetSession?: boolean;
  saveApi?: SaveApi;
  onChanged?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const t = useTranslate();
  const [forwards, setForwards] = useState<TerminalForward[]>(session.forwards ?? []);
  const [kind, setKind] = useState<PortForwardKind>("local");
  const [listenPort, setListenPort] = useState("");
  const [destination, setDestination] = useState("");
  useInputLostOnLock(listenPort !== "" || destination !== "");
  const [save, setSave] = useState(false);
  const [busy, setBusy] = useState(false);
  // changing は、停止しているか、もう一度開始している転送の ID である。
  const [changing, setChanging] = useState("");
  // 始めた・止めたことはトーストで知らせる（済んだ操作の結果は、画面に出し続けない）。
  const showToast = useToast();
  const [error, setError] = useState("");

  useEffect(() => setForwards(session.forwards ?? []), [session.forwards]);
  const connected = session.state === "connected";
  const canSave = savedConnectionOf(session) !== undefined;
  const listenError = listenPort === "" || validForwardPort(listenPort) ? "" : t("conn.forwardInvalidPort");
  const destinationError = kind === "dynamic" || destination === "" || validForwardDestination(destination)
    ? ""
    : t("conn.forwardInvalidDestination");
  const canStart = connected && validForwardPort(listenPort) && (kind === "dynamic" || validForwardDestination(destination));
  const title = terminalSubtitle(session, t);

  async function start() {
    if (!canStart) return;
    setBusy(true);
    setError("");
    try {
      const listed = await api.startTerminalForward(session.id, {
        kind,
        listenPort: Number(listenPort),
        ...(kind !== "dynamic" ? { destination } : {}),
      });
      const current = listed.sessions.find((candidate) => candidate.id === session.id);
      setForwards(current?.forwards ?? []);
      if (save) {
        try {
          await saveToConnection({ kind, listenPort, destination, session, api: saveApi });
        } catch {
          setError(t("terminal.forwardSaveFailed"));
          showToast(t("terminal.forwardStarted"), { tone: "success" });
          setListenPort("");
          setDestination("");
          await onChanged?.();
          return;
        }
      }
      showToast(t(save ? "terminal.forwardStartedAndSaved" : "terminal.forwardStarted"), { tone: "success" });
      setListenPort("");
      setDestination("");
      await onChanged?.();
    } catch (caught) {
      setError(describeForwardFailure(t, caught));
    } finally {
      setBusy(false);
    }
  }

  async function change(forward: TerminalForward, operation: "retry" | "stop") {
    setChanging(forward.id);
    setError("");
    try {
      const listed = operation === "retry"
        ? await api.retryTerminalForward(session.id, forward.id)
        : await api.stopTerminalForward(session.id, forward.id);
      const current = listed.sessions.find((candidate) => candidate.id === session.id);
      setForwards(current?.forwards ?? []);
      showToast(t(operation === "retry" ? "terminal.forwardStarted" : "terminal.forwardStopped"), { tone: "success" });
      await onChanged?.();
    } catch (caught) {
      const problem = operation === "retry" ? specificForwardProblem(caught) : "";
      if (problem === "") {
        setError(describeForwardFailure(t, caught));
        return;
      }
      // 理由は、その転送の行にすでに出している。上の知らせにも書くと、同じ文が2つ並ぶ。
      setForwards((current) => current.map((shown) => shown.id === forward.id ? { ...shown, problem } : shown));
      showToast(t("terminal.forwardProblem.failed"));
    } finally {
      setChanging("");
    }
  }

  return (
    <ModalShell
      labelledBy="terminal-forward-heading"
      onDismiss={() => {
        if (!busy && changing === "") onClose();
      }}
      panelClassName="flex max-h-full w-full max-w-2xl flex-col overflow-hidden"
    >
        <header className="flex items-start gap-3 border-b border-line px-4 py-4 sm:px-5">
          <div className="min-w-0 grow">
            <h2 id="terminal-forward-heading" className="text-base font-semibold text-ink">{t("terminal.portForwarding")}</h2>
            <p className={`mt-1 ${hintText}`}>{t("terminal.forwardDescription", { title })}</p>
          </div>
          <Button disabled={busy || changing !== ""} onClick={onClose}>{t("terminal.forwardClose")}</Button>
        </header>

        <div className="flex min-h-0 flex-col gap-5 overflow-y-auto p-4 sm:p-5">
          {error === "" ? null : <Notice tone="danger">{error}</Notice>}
          {session.state === "reconnecting" ? <Notice>{t("terminal.forwardPausedReconnect")}</Notice> : null}

          <section aria-labelledby="terminal-forward-list" className="flex flex-col gap-2">
            <h3 id="terminal-forward-list" className={sectionHeading}>{t("terminal.forwardList")}</h3>
            {forwards.length === 0 ? <p className={hintText}>{t("terminal.forwardNone")}</p> : (
              <Card tone="subtle">
                {forwards.map((forward) => (
                  <div key={forward.id || `${forward.kind}-${forward.listen}-${forward.to}`} className="flex flex-col gap-2 border-t border-hairline px-3 py-3 first:border-t-0 sm:flex-row sm:items-center">
                    <div className="min-w-0 grow">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`size-2 rounded-full ${forward.problem === "" ? "bg-live" : "bg-danger"}`} aria-hidden="true" />
                        <span className="text-sm font-medium text-ink">{forwardLabel(t, forward)}</span>
                        <span className="rounded-sm bg-tree px-1.5 py-0.5 text-3xs text-ink-muted">{t(forward.temporary ? "terminal.forwardTemporary" : "terminal.forwardSaved")}</span>
                      </div>
                      <p className="mt-1 break-all font-mono text-xs text-ink-muted">{forwardAddress(forward, t)}</p>
                      {forward.temporary || forward.kind === "agent" || forward.problem !== "" ? null : <p className={`mt-1 ${hintText}`}>{t("terminal.forwardSavedStopHint")}</p>}
                      {forward.problem === "" ? null : <p role="alert" className="mt-1 text-xs text-danger">{describeForwardProblem(t, forward.problem)}</p>}
                      {forward.problem !== "" && forward.kind === "agent" ? <p className={`mt-1 ${hintText}`}>{t("terminal.forwardReconnectHint")}</p> : null}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      {forward.kind === "agent" ? null : <CopyButton value={forwardCopyValue(forward)} labelKey="copy.address" small={false} />}
                      {forward.kind === "agent" || forward.id === "" ? null : forward.problem !== "" ? (
                        <Button busy={changing === forward.id} busyLabel={t("busy.starting")} disabled={!connected || changing !== ""} onClick={() => void change(forward, "retry")}>
                          {t("terminal.forwardRetry")}
                        </Button>
                      ) : (
                        <Button kind="danger" busy={changing === forward.id} busyLabel={t("busy.stopping")} disabled={changing !== ""} onClick={() => void change(forward, "stop")}>
                          {t("terminal.forwardStop")}
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </Card>
            )}
          </section>

          <section aria-labelledby="terminal-forward-new" className="flex flex-col gap-3 border-t border-line pt-4">
            <h3 id="terminal-forward-new" className={sectionHeading}>{t("terminal.forwardNew")}</h3>
            <Notice>{t("conn.forwardLoopbackOnly")}</Notice>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("conn.forwardType")}>
                <select className={control} value={kind} disabled={!connected || busy} onChange={(event) => setKind(event.currentTarget.value as PortForwardKind)}>
                  <option value="local">{t("conn.forwardLocal")}</option>
                  <option value="remote">{t("conn.forwardRemote")}</option>
                  <option value="dynamic">{t("conn.forwardDynamic")}</option>
                </select>
              </Field>
              <Field label={t(kind === "remote" ? "conn.forwardRemoteListenPort" : "conn.forwardListenPort")} error={listenError}>
                <input {...asciiTextEntry} autoFocus={!hasOnScreenKeyboard()} inputMode="numeric" className={control} value={listenPort} disabled={!connected || busy} onChange={(event) => setListenPort(event.currentTarget.value)} />
              </Field>
              {kind !== "dynamic" ? (
                <div className="sm:col-span-2">
                  <Field label={t("conn.forwardDestination")} error={destinationError}>
                    <input {...asciiTextEntry} aria-label={t("conn.forwardDestination")} className={control} placeholder="127.0.0.1:5432" value={destination} disabled={!connected || busy} onChange={(event) => setDestination(event.currentTarget.value)} />
                  </Field>
                </div>
              ) : null}
            </div>
            <ForwardRoute placement="dialog" draft={{ kind, sshServer: title, listenPort, destination }} />
            {kind === "remote" ? <p className={hintText}>{t("conn.forwardRemotePermission")}</p> : null}
            {isRunTargetSession ? null : (
              <CheckboxField
                label={t("terminal.forwardSaveConnection")}
                hint={t(canSave ? "terminal.forwardSaveHint" : "terminal.forwardSaveUnavailable")}
                checked={save}
                disabled={!canSave || busy}
                onChange={setSave}
              />
            )}
            {!connected ? <Notice>{t("terminal.forwardNeedsConnection")}</Notice> : null}
            <ActionArea placement="inline">
              <Button kind="primary" busy={busy} busyLabel={t("busy.starting")} disabled={!canStart} onClick={() => void start()}>
                {t("terminal.forwardStart")}
              </Button>
            </ActionArea>
          </section>
        </div>
    </ModalShell>
  );
}

async function saveToConnection({ kind, listenPort, destination, session, api }: {
  kind: PortForwardKind;
  listenPort: string;
  destination: string;
  session: TerminalSession;
  api: SaveApi;
}) {
  if (session.alias === undefined || session.alias === "") throw new Error("connection_not_saved");
  const overview = await api.overview();
  const matches = overview.hosts.filter((host) => host.identity.alias === session.alias);
  if (matches.length !== 1) throw new Error("connection_not_unique");
  const identity = matches[0]?.identity;
  if (identity === undefined) throw new Error("connection_not_found");
  const detail = await api.host(identity.path, identity.alias);
  await api.save({
    kind: "host_fields",
    path: identity.path,
    alias: identity.alias,
    base: detail.file.contents,
    fields: [{
      action: "add",
      ...forwardDirective(kind, listenPort, destination),
    }],
  });
}

function forwardLabel(t: ReturnType<typeof useTranslate>, forward: TerminalForward) {
  if (forward.kind === "remote") return t("conn.forwardRemote");
  if (forward.kind === "dynamic") return t("conn.forwardDynamic");
  if (forward.kind === "agent") return t("terminal.forwardAgentLabel");
  return t("conn.forwardLocal");
}

function forwardAddress(forward: TerminalForward, t: ReturnType<typeof useTranslate>): string {
  if (forward.kind === "remote") return t("terminal.forwardRemoteAddress", { listen: forward.listen, to: forward.to });
  if (forward.kind === "dynamic") return `socks5://${forward.listen}`;
  if (forward.kind === "agent") return forward.listen;
  return `${forward.listen} → ${forward.to}`;
}

// forwardCopyValue は、ほかのプログラムに貼る宛先。SOCKS の転送は、そのまま設定に書ける形にする。
function forwardCopyValue(forward: TerminalForward): string {
  return forward.kind === "dynamic" ? `socks5://${forward.listen}` : forward.listen;
}
