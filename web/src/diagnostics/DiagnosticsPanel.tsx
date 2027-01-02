import { useEngineApis } from "../shell/engineApis";
import { useEffect, useState, type FormEvent } from "react";
import { ConfigDiagnosticList } from "../sshconfig/ConfigDiagnosticList";
import { stopsSSHCommand } from "../sshconfig/configDiagnostics";
import { type AuthenticationResponse, type ConfigCheckResponse, type DiagnosticsApi, type EffectiveResponse, type ReachabilityResponse } from "../api/diagnostics";
import {
  Field,
  control,
  hintText,
  sectionHeading,
} from "../ui/form";
import { useTranslate } from "../i18n/context";
import {
  complexityShowsDetail,
  describeAuthentication,
  describeComplexity,
  describeReachability,
  describeRouteStep,
  reachabilityDotColor,
  reachabilityNoticeKey,
} from "./diagnosticLabels";
import { InlineCodeText } from "../ui/InlineCodeText";
import { Button, Notice } from "../ui/surface";
import { PageHeader, PageSection } from "../ui/page";
import { ValueSourceTable } from "../sshconfig/ValueSourceTable";
import { Icon } from "../ui/icons";
import { useAsyncOperation } from "../ui/useAsyncOperation";
import { useRequestGeneration } from "../ui/useRequestGeneration";
import { VPNRouteWait } from "../vpn/VPNRouteWait";
import { connectionsOnRoute } from "./connectionsOnRoute";
import { ExecutableDirectiveConfirmation } from "./ExecutableDirectiveConfirmation";
import { unavoidableDirectives, type ExecutableDirective } from "./executableDirectives";
import { relativeConfigPath } from "./relativeConfigPath";
import { SSHUnusableNotice } from "./SSHUnusableNotice";
import { asciiTextEntry } from "../ui/softKeyboard";
import { CheckStoppedError, useStoppableCheck } from "./useStoppableCheck";

const mobileTouchTargets = "[&_button]:min-h-10 md:[&_button]:min-h-0";

type AuthenticationTest = { confirm: ExecutableDirective[] } | { result: AuthenticationResponse };

type DiagnosticCheck = "explain" | "reachability" | "authentication";

// CheckButton は、検査のボタンと、押したときに始めるもの。
type CheckButton = { id: DiagnosticCheck; label: string; busyLabel: string; start: () => void };

type DiagnosticsPanelProps = {
  api?: DiagnosticsApi;
  hosts?: string[];
  host?: string;
};

export function DiagnosticsPanel({ api: apiOverride, host, hosts = [] }: DiagnosticsPanelProps) {
  const engineApis = useEngineApis();
  const api = apiOverride ?? engineApis.diagnostics;
  const t = useTranslate();
  const embedded = host !== undefined;
  const [typedAlias, setTypedAlias] = useState("");
  const alias = host ?? typedAlias;
  const [config, setConfig] = useState<ConfigCheckResponse | null>(null);
  const [effective, setEffective] = useState<EffectiveResponse | null>(null);
  const [reach, setReach] = useState<ReachabilityResponse | null>(null);
  const [auth, setAuth] = useState<AuthenticationResponse | null>(null);
  // pendingDirectives are the commands an authentication test would run; the test waits until they are confirmed.
  const [pendingDirectives, setPendingDirectives] = useState<ExecutableDirective[]>([]);
  const check = useAsyncOperation();
  // startedCheck は、最後に押した検査のボタン。待っている間、そのボタンだけを回る印と待つ間の文言にする。
  const [startedCheck, setStartedCheck] = useState<DiagnosticCheck | null>(null);
  const { fail: reportFailure, clearError } = check;
  const authenticationCheck = useStoppableCheck();
  const { reset: resetAuthenticationCheck } = authenticationCheck;
  // testedRoute は、最後に認証を確かめた接続先の、接続ルートの踏み台である。
  const [testedRoute, setTestedRoute] = useState<EffectiveResponse["route"]>([]);
  // The alias can change while a check runs (typed, or a new fixed host), and a
  // result does not name the alias it is for. A check whose alias has changed
  // since it started is dropped instead of answering for the new alias.
  const checkRequests = useRequestGeneration();

  useEffect(() => {
    if (embedded) return;
    let active = true;
    void api
      .configCheck()
      .then((result) => {
        if (active) setConfig(result);
      })
      .catch(() => {
        if (active) reportFailure(t("diag.configUnreadable"));
      });
    return () => {
      active = false;
    };
  }, [api, embedded, t, reportFailure]);

  useEffect(() => {
    checkRequests.retire();
    setEffective(null);
    setReach(null);
    setAuth(null);
    setPendingDirectives([]);
    resetAuthenticationCheck();
    clearError();
  }, [alias, checkRequests, clearError, resetAuthenticationCheck]);

  function run<T>(operation: () => Promise<T>, apply: (value: T) => void, failure: string) {
    const isCurrent = checkRequests.begin();
    return check.run(operation, {
      apply: (value) => {
        if (isCurrent()) apply(value);
      },
      describe: (error) => (isCurrent() && !(error instanceof CheckStoppedError) ? failure : ""),
    });
  }

  const directives = effective?.executableDirectives ?? [];
  const stoppingDiagnostics = config?.diagnostics.filter(stopsSSHCommand) ?? [];
  const otherDiagnostics = config?.diagnostics.filter((diagnostic) => !stopsSSHCommand(diagnostic)) ?? [];
  // ページの上（SSHUnusableNotice）に出した行は、解析の注意に繰り返さない。
  const complexities = (effective?.complexities ?? []).filter((note) =>
    !stoppingDiagnostics.some((diagnostic) => diagnostic.code === note.code && diagnostic.path === note.path && diagnostic.line === note.line));

  const explain: CheckButton = {
    id: "explain",
    label: t("diag.explain"),
    busyLabel: t("busy.checking"),
    start: () => void run(() => api.effective(alias), setEffective, t("diag.explainFailed")),
  };
  const checks: CheckButton[] = [
    explain,
    {
      id: "reachability",
      label: t("diag.checkReachability"),
      busyLabel: t("busy.checking"),
      start: () => void run(() => api.reachability(alias), setReach, t("diag.reachabilityFailed")),
    },
    {
      id: "authentication",
      label: t("diag.testAuthentication"),
      busyLabel: t("busy.authenticating"),
      start: () => void run(() => authenticationCheck.run(testAuthentication), applyAuthenticationTest, t("diag.authenticationFailed")),
    },
  ];

  // testAuthentication runs the test unless it would run a command the user has not confirmed yet.
  async function testAuthentication(signal: AbortSignal): Promise<AuthenticationTest> {
    const inspection = effective ?? await api.effective(alias);
    signal.throwIfAborted();
    setTestedRoute(inspection.route);
    const unavoidable = unavoidableDirectives(inspection.executableDirectives);
    if (unavoidable.length > 0) return { confirm: unavoidable };
    return { result: await api.authentication(alias, false, signal) };
  }

  function stopAuthentication() {
    authenticationCheck.stop();
    // 前に確かめた結果を、停止した確認の結果に見せない。
    setAuth(null);
  }

  function applyAuthenticationTest(test: AuthenticationTest) {
    if ("confirm" in test) {
      setPendingDirectives(test.confirm);
      return;
    }
    setPendingDirectives([]);
    setAuth(test.result);
  }

  // 確かめたあとの認証の検査は、確認の欄の［確認して認証を実行］が待つ間の印を出すので、上の［認証を確認］には出さない。
  function acknowledgeAndTestAuthentication() {
    setStartedCheck(null);
    const testAcknowledged = async (signal: AbortSignal) => ({ result: await api.authentication(alias, true, signal) });
    void run(() => authenticationCheck.run(testAcknowledged), applyAuthenticationTest, t("diag.authenticationFailed"));
  }

  function startCheck(diagnostic: CheckButton) {
    setStartedCheck(diagnostic.id);
    // 前の認証の確認を停止したことの表示を、次の検査を始めるときに消す。
    resetAuthenticationCheck();
    diagnostic.start();
  }

  // 接続名の欄の Enter で始めるのは設定の解析だけにする。ほかの2つと違い、接続先に何も送らない。
  function explainOnSubmit(event: FormEvent) {
    event.preventDefault();
    startCheck(explain);
  }
  const blocked = check.busy || alias === "";
  // restingText は、検査を待っていないときに、検査のボタンの下で言うこと。
  const restingText = alias === "" ? "diag.needsAlias" : authenticationCheck.state === "stopped" ? "diag.authenticationStopped" : "diag.idle";
  const hasResults = effective !== null || reach !== null || auth !== null;

  return (
    <section
      aria-label={embedded ? t("diag.forHost", { host: host ?? "" }) : undefined}
      className={`${embedded ? "flex flex-col gap-4" : "flex flex-col gap-[22px]"} ${mobileTouchTargets}`}
    >
      {embedded ? null : (
        <PageHeader title={t("diag.heading")} description={t("diag.pageDescription")} />
      )}

      {config === null ? null : <SSHUnusableNotice diagnostics={stoppingDiagnostics} rootConfig={config.root} />}

      {check.error ? (
        <Notice tone="danger">{check.error}</Notice>
      ) : null}

      <section aria-label={t("diag.heading")} className={embedded ? "" : "border-t border-line pt-5"}>
        <div className="flex flex-col gap-4">
          <form onSubmit={explainOnSubmit} className="flex flex-wrap items-end gap-3">
            {embedded ? (
              <div className="min-w-0 flex-1">
                <p className="text-xs text-ink-faint">{t("diag.hostAlias")}</p>
                <p title={alias} className="mt-1 truncate font-name text-base font-semibold text-ink">{alias}</p>
              </div>
            ) : (
              <div className="min-w-56 flex-1 sm:max-w-sm">
                <Field label={t("diag.hostAlias")}>
                  <input {...asciiTextEntry}
                    value={typedAlias}
                    onChange={(event) => setTypedAlias(event.target.value)}
                    list="diagnostic-host-options"
                    placeholder={t("diag.hostAliasPlaceholder")}
                    className={`${control} font-mono`}
                  />
                </Field>
                <datalist id="diagnostic-host-options">
                  {hosts.map((candidate) => <option key={candidate} value={candidate}>{candidate}</option>)}
                </datalist>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {checks.map((diagnostic) => (
                <Button
                  key={diagnostic.id}
                  {...(diagnostic === explain ? { kind: "primary", type: "submit" } : { onClick: () => startCheck(diagnostic) })}
                  busy={check.busy && startedCheck === diagnostic.id}
                  busyLabel={diagnostic.busyLabel}
                  disabled={blocked}
                >
                  {diagnostic.label}
                </Button>
              ))}
              {authenticationCheck.state === "waiting" ? <Button onClick={stopAuthentication}>{t("diag.stopAuthentication")}</Button> : null}
            </div>
          </form>
          {/* 検査を待っている間は、押したボタンが待つ間の文言（「確認中…」）を言うので、この行は出さない。 */}
          {check.busy ? null : (
            <p aria-live="polite" className="flex items-center gap-2 text-xs text-ink-muted">
              <span className={`h-2 w-2 rounded-full ${restingText === "diag.idle" ? "bg-live" : "bg-ink-faint"}`} />
              {t(restingText)}
            </p>
          )}
          {authenticationCheck.state === "waiting" ? <VPNRouteWait connections={connectionsOnRoute(alias, testedRoute)} /> : null}
        </div>
      </section>

      {pendingDirectives.length === 0 ? null : (
        <ExecutableDirectiveConfirmation directives={pendingDirectives} busy={check.busy} onAcknowledge={acknowledgeAndTestAuthentication} />
      )}

      {hasResults ? <div className="flex flex-col border-t border-line">
      {directives.length > 0 ? (
        <div className="mt-5"><Notice live={false} titleLevel={3} title={t("diag.canRunCommand")}>
          <p>{t("conn.analysisTokenWarning")}</p>
          <ul className="mt-2 flex flex-col gap-1">
            {directives.map((directive) => (
              <li key={`${directive.path}:${directive.line}:${directive.keyword}`}>
                <span className="text-ink-muted">
                  {t("diag.directiveAt", {
                    keyword: directive.keyword,
                    path: directive.path,
                    line: directive.line,
                  })}
                </span>
                <pre className="whitespace-pre-wrap break-all text-ink">{directive.command}</pre>
              </li>
            ))}
          </ul>
        </Notice></div>
      ) : null}


      {effective && effective.sources.length > 0 ? (
        <section className="py-4">
          <ValueSourceTable sources={effective.sources} label={t("diag.sourcesCaption")} captionShown showCondition />
        </section>
      ) : null}


      {effective && effective.route.length > 0 ? (
        <section className="border-t border-line py-4 text-sm">
          <div className="mb-3 flex items-center gap-2">
            <Icon name="connections" className="h-4 w-4 text-ink-muted" />
            <h3 className={sectionHeading}>{t("diag.route")}</h3>
          </div>
          <ol className="flex flex-col gap-2">
            {effective.route.map((stage) => (
              <li key={`${stage.order}-${stage.hop}`} className="flex items-start gap-3" style={{ marginInlineStart: `${stage.depth}rem` }}>
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-select-fill font-mono text-3xs text-ink-muted">{stage.order}</span>
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <p className="font-medium text-ink">{describeRouteStep(t, stage)}</p>
                  {stage.complex ? <p className="text-notice-ink">{t("diag.hopComplex", { hop: stage.hop })}</p> : null}
                </div>
              </li>
            ))}
          </ol>
        </section>
      ) : null}


      {complexities.length > 0 ? (
        <div className="my-3"><Notice live={false} titleLevel={3} title={t("diag.notSimple")}>
          <p><InlineCodeText text={t("diag.notSimpleDetail")} /></p>
          <ul className="mt-2 flex flex-col gap-1">
            {complexities.map((note, index) => (
              <li key={`${note.code}-${note.path}-${note.line}-${index}`}>
                <span className="text-ink">{describeComplexity(t, note)}</span>
                <span className="ml-2 text-ink-muted">{`${note.path}:${note.line}`}</span>
                {note.condition === "" ? null : <span className="ml-2 text-ink-faint">{t("diag.inside", { condition: note.condition })}</span>}
                {note.detail === "" || !complexityShowsDetail(note.code) ? null : <p className="font-mono text-xs text-ink-muted">{note.detail}</p>}
              </li>
            ))}
          </ul>
        </Notice></div>
      ) : null}

      {reach || auth ? <div className="grid border-t border-line md:grid-cols-2 md:divide-x md:divide-line">
        {reach ? (
          <section className="flex flex-col gap-2 py-4 text-sm md:pr-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className={sectionHeading}>{t("diag.reachability")}</h3>
              <span className={`h-2 w-2 rounded-full ${reachabilityDotColor(reach.outcome)}`} />
            </div>
            <p className="font-mono text-xs text-ink">{reach.address}</p>
            <p className="font-medium text-ink">{describeReachability(t, reach.outcome)}</p>
            <p className={hintText}>{t(reachabilityNoticeKey(reach.outcome))}</p>
          </section>
        ) : null}

        {auth ? (
          <section className="flex flex-col gap-2 border-t border-line py-4 text-sm md:border-t-0 md:pl-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className={sectionHeading}>{t("diag.authentication")}</h3>
              <span className={`h-2 w-2 rounded-full ${auth.authenticated ? "bg-live" : "bg-notice-ink"}`} />
            </div>
            <p className="font-medium text-ink">{describeAuthentication(t, auth.outcome)}</p>
            {auth.method ? (
              <p className={hintText}>{t("diag.authenticationMethod", { method: auth.method })}</p>
            ) : null}
            {auth.detail ? (
              <pre className="whitespace-pre-wrap break-all font-mono text-xs text-ink-muted">{auth.detail}</pre>
            ) : null}
          </section>
        ) : null}
      </div> : null}
      </div> : null}

      {config ? (
        <PageSection heading={t("diag.configuration")} meta={String(config.files.length)}>
          <ul className="divide-y divide-line">
            {config.files.map((file) => {
              const errors = stoppingDiagnostics.filter((diagnostic) => diagnostic.path === file.path);
              // 0 は、行ではなくファイル全体の誤りである。
              const errorLines = errors.map((diagnostic) => diagnostic.line).filter((line) => line > 0);
              return (
                <li key={file.path} className="flex items-baseline gap-2 py-2.5 font-mono text-xs text-ink-muted">
                  <span className={`mt-[5px] size-1.5 shrink-0 self-start rounded-full ${errors.length > 0 ? "bg-danger" : file.missing ? "bg-notice-ink" : "bg-live"}`} />
                  <span title={file.path} className="min-w-0 [overflow-wrap:anywhere]">{relativeConfigPath(config.root, file.path)}</span>
                  {file.missing ? <span className="shrink-0 text-notice-ink">{t("diag.missingSuffix")}</span> : null}
                  {errorLines.length > 0 ? <span className="text-danger">{t("diag.errorLinesSuffix", { lines: errorLines.join(", ") })}</span> : null}
                </li>
              );
            })}
          </ul>
          {otherDiagnostics.length > 0 ? (
            <ConfigDiagnosticList diagnostics={otherDiagnostics} className="mt-2 rounded-inset bg-well px-3 py-2" />
          ) : null}
        </PageSection>
      ) : null}
    </section>
  );
}
