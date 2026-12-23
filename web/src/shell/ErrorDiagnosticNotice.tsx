import { ShownMachineWording, useTranslate } from "../i18n/context";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import { withStorageReason } from "../ui/storageFailureMessage";
import { Banner, bannerButton } from "../ui/Banner";
import { CopyButton } from "../ui/CopyButton";
import { Button } from "../ui/surface";
import type { RequestFailureDiagnostic } from "../api/client";
import { runTargetOfPath } from "../api/remoteEngines";
import { isRegistrationFailure } from "../api/storageFailures";
import { workspaceRefusalMessages } from "../api/workspaceRefusals";

export function diagnosticReport(version: string, diagnostic: RequestFailureDiagnostic): string {
  const lines = [
    `Version: ${version || "unknown"}`,
    `Code: ${diagnostic.code}`,
    `HTTP: ${diagnostic.status === 0 ? "network unavailable" : diagnostic.status}`,
    `Operation: ${diagnostic.method.toUpperCase()} ${diagnostic.path}`,
  ];
  if (diagnostic.detail !== undefined) lines.push(`Detail: ${diagnostic.detail}`);
  return lines.join("\n");
}

type ErrorDiagnosticNoticeProps = {
  diagnostic: RequestFailureDiagnostic;
  version: string;
  onClose: () => void;
};

// 失敗の文は、失敗した要求が相手にしたエンジンのマシンの話として出す。リモートセッションを選んでいるあいだも、
// クライアントのエンジンへの要求（画面が読むプリセットの保存など）は失敗する。
export function ErrorDiagnosticNotice(props: ErrorDiagnosticNoticeProps) {
  return (
    <ShownMachineWording runTarget={runTargetOfPath(props.diagnostic.path)}>
      <RequestFailureBanner {...props} />
    </ShownMachineWording>
  );
}

function FailureExplanation({ code }: { code: string }) {
  const t = useTranslate();
  if (isRegistrationFailure(code)) {
    return (
      <>
        <p>{withStorageReason(t, t("diagnostic.browserNotRegistered"), code)}</p>
        <p>{t("diagnostic.browserNotRegisteredRemedy")}</p>
      </>
    );
  }
  return <p>{t(workspaceRefusalMessages[code] ?? "diagnostic.requestFailedHint", { code })}</p>;
}

function RequestFailureBanner({ diagnostic, version, onClose }: ErrorDiagnosticNoticeProps) {
  const t = useTranslate();
  const report = diagnosticReport(version, diagnostic);

  return (
    <Banner
      tone="danger"
      labelledBy="request-failure-heading"
      multiline
      actions={(
        <Button small onClick={onClose} className={bannerButton}>
          {t("diagnostic.dismiss")}
        </Button>
      )}
      details={(
        <details>
          <DisclosureSummary className="text-ink-muted">{t("diagnostic.showDetails")}</DisclosureSummary>
          <pre className="mt-2 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-card p-2 text-ink">
            {report}
          </pre>
          <div className="mt-2">
            <CopyButton value={report} labelKey="copy.diagnosticReport" />
          </div>
        </details>
      )}
    >
      <h2 id="request-failure-heading" className="text-sm font-semibold text-danger">
        {t("diagnostic.requestFailed")}
      </h2>
      <div className="mt-1 leading-5 text-ink-muted"><FailureExplanation code={diagnostic.code} /></div>
    </Banner>
  );
}
