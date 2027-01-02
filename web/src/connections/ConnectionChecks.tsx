import { useEffect, useState } from "react";
import type { AuthenticationResponse, DiagnosticsApi, EffectiveResponse, ReachabilityResponse } from "../api/diagnostics";
import { useTranslate } from "../i18n/context";
import { connectionsOnRoute } from "../diagnostics/connectionsOnRoute";
import { describeAuthentication, describeReachability, reachabilityNoticeKey } from "../diagnostics/diagnosticLabels";
import { ExecutableDirectiveConfirmation } from "../diagnostics/ExecutableDirectiveConfirmation";
import { unavoidableDirectives, type ExecutableDirective } from "../diagnostics/executableDirectives";
import { CheckStoppedError, useStoppableCheck } from "../diagnostics/useStoppableCheck";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import { hintText } from "../ui/form";
import { Icon } from "../ui/icons";
import { InlinePanel } from "../ui/InlinePanel";
import { Button } from "../ui/surface";
import { VPNRouteWait } from "../vpn/VPNRouteWait";

type ChecksApi = Pick<DiagnosticsApi, "effective" | "reachability" | "authentication">;

type ConnectionChecksProps = {
  alias: string;
  api: ChecksApi;
  disabled: boolean;
  resetKey: string | number;
};

export function ConnectionChecks({ alias, api, disabled, resetKey }: ConnectionChecksProps) {
  const t = useTranslate();
  const [reachability, setReachability] = useState<ReachabilityResponse | null>(null);
  const [authentication, setAuthentication] = useState<AuthenticationResponse | null>(null);
  const [pendingDirectives, setPendingDirectives] = useState<ExecutableDirective[]>([]);
  const [reachabilityError, setReachabilityError] = useState("");
  const [authenticationError, setAuthenticationError] = useState("");
  // busy は、待っている検査。確かめたあとの認証（acknowledgedAuthentication）は確認の欄の［確認して認証を実行］が
  // 待つ間の印を出すので、上の［保存済み設定で認証を確認］とは分けて持つ。
  const [busy, setBusy] = useState<"reachability" | "authentication" | "acknowledgedAuthentication" | null>(null);
  // route は、最後に認証を確かめた接続先の、接続ルートの踏み台である。
  const [route, setRoute] = useState<EffectiveResponse["route"]>([]);
  const authenticationCheck = useStoppableCheck();
  const { reset: resetAuthenticationCheck } = authenticationCheck;

  useEffect(() => {
    setReachability(null);
    setAuthentication(null);
    setPendingDirectives([]);
    setReachabilityError("");
    setAuthenticationError("");
    setBusy(null);
    resetAuthenticationCheck();
  }, [alias, resetKey, resetAuthenticationCheck]);

  async function checkReachability() {
    if (disabled || busy !== null) return;
    setBusy("reachability");
    setReachabilityError("");
    try {
      setReachability(await api.reachability(alias));
    } catch {
      setReachability(null);
      setReachabilityError(t("diag.reachabilityFailed"));
    } finally {
      setBusy(null);
    }
  }

  // authenticate は、work が返した結果を表示する。確かめる前に確認の要るコマンドがあれば、work は null を返す。
  async function authenticate(started: "authentication" | "acknowledgedAuthentication", work: (signal: AbortSignal) => Promise<AuthenticationResponse | null>) {
    setBusy(started);
    setAuthenticationError("");
    try {
      const result = await authenticationCheck.run(work);
      if (result === null) return;
      setAuthentication(result);
      setPendingDirectives([]);
    } catch (failure) {
      // 停止したときは、停止する操作と接続先の切り替えが表示を決めている。
      if (failure instanceof CheckStoppedError) return;
      setAuthentication(null);
      setAuthenticationError(t("diag.authenticationFailed"));
    } finally {
      setBusy(null);
    }
  }

  async function checkAuthentication() {
    if (disabled || busy !== null) return;
    setPendingDirectives([]);
    await authenticate("authentication", async (signal) => {
      const inspection = await api.effective(alias);
      signal.throwIfAborted();
      setRoute(inspection.route);
      const unavoidable = unavoidableDirectives(inspection.executableDirectives);
      if (unavoidable.length === 0) return api.authentication(alias, false, signal);
      setPendingDirectives(unavoidable);
      return null;
    });
  }

  function stopAuthentication() {
    authenticationCheck.stop();
    // 前に確かめた結果を、停止した確認の結果に見せない。
    setAuthentication(null);
  }

  const blocked = disabled || busy !== null;
  const hasResult = reachability !== null || authentication !== null;

  return (
    <section aria-label={t("conn.checksLabel")} className="flex flex-col gap-1.5 pt-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button small busy={busy === "reachability"} busyLabel={t("busy.checking")} disabled={blocked} onClick={() => void checkReachability()} className="max-w-full whitespace-normal text-left">
          {t("conn.checkReachability")}
        </Button>
        <Button small busy={busy === "authentication"} busyLabel={t("busy.authenticating")} disabled={blocked} onClick={() => void checkAuthentication()} className="max-w-full whitespace-normal text-left">
          {t("conn.checkAuthentication")}
        </Button>
        {authenticationCheck.state === "waiting" ? <Button small onClick={stopAuthentication}>{t("diag.stopAuthentication")}</Button> : null}
      </div>

      {authenticationCheck.state === "waiting" ? <VPNRouteWait connections={connectionsOnRoute(alias, route)} /> : null}
      {authenticationCheck.state === "stopped" ? <InlinePanel><p role="status" className="text-xs text-ink-muted">{t("diag.authenticationStopped")}</p></InlinePanel> : null}

      {reachabilityError === "" ? null : <CheckLine passed={false} text={reachabilityError} />}
      {authenticationError === "" ? null : <CheckLine passed={false} text={authenticationError} />}

      {pendingDirectives.length === 0 ? null : (
        <ExecutableDirectiveConfirmation directives={pendingDirectives} busy={busy === "acknowledgedAuthentication"} onAcknowledge={() => void authenticate("acknowledgedAuthentication", (signal) => api.authentication(alias, true, signal))} />
      )}

      {reachability === null ? null : (
        <CheckLine
          passed={reachability.outcome === "reached"}
          text={t("conn.checkResult", { check: t("diag.reachability"), result: describeReachability(t, reachability.outcome) })}
          detail={reachability.address}
        />
      )}
      {authentication === null ? null : (
        <CheckLine
          passed={authentication.outcome === "authenticated"}
          text={t("conn.checkResult", { check: t("diag.authentication"), result: describeAuthentication(t, authentication.outcome) })}
          detail={authentication.method === "" ? "" : t("diag.authenticationMethod", { method: authentication.method })}
        />
      )}
      {/* 結果の読み方（直接つないだので踏み台を使っていない、など）と、認証の生の出力は、開いたときだけ見せる。 */}
      {!hasResult ? null : (
        <details className="text-xs text-ink-muted">
          <DisclosureSummary className="py-0.5 text-xs text-ink-muted">{t("conn.checksDetails")}</DisclosureSummary>
          <div className="mt-1.5 flex flex-col gap-1.5">
            {reachability === null ? null : <p className={hintText}>{t(reachabilityNoticeKey(reachability.outcome))}</p>}
            {authentication === null || authentication.detail === "" ? null : (
              <pre className="whitespace-pre-wrap break-all font-mono text-xs text-ink-muted">{authentication.detail}</pre>
            )}
          </div>
        </details>
      )}
    </section>
  );
}

// CheckLine は、確認の結果の1行：通ったかの印、結果の文、宛先や認証の方法。
function CheckLine({ passed, text, detail = "" }: { passed: boolean; text: string; detail?: string }) {
  return (
    <p role="status" className={`flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs leading-[18px] ${passed ? "text-success" : "text-notice-ink"}`}>
      <span className="flex items-baseline gap-1.5">
        <Icon name={passed ? "check" : "warning"} className="mt-0.5 size-3.5 shrink-0 self-start" />
        {text}
      </span>
      {detail === "" ? null : <span className="font-mono text-xs text-ink-faint">{detail}</span>}
    </p>
  );
}
