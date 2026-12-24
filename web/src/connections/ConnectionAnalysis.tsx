import { useEffect, useState } from "react";
import { shownFilePath } from "../android/shownFilePath";
import type { HostDetail } from "../api/config";
import type { DiagnosticsApi, EffectiveResponse } from "../api/diagnostics";
import { useTranslate } from "../i18n/context";
import { ValueSourceTable } from "../sshconfig/ValueSourceTable";
import { hintText } from "../ui/form";
import { Button, Notice } from "../ui/surface";
import { EditorSection } from "./EditorSection";
import { NoticeList } from "./NoticeList";
import { useAsyncOperation } from "../ui/useAsyncOperation";

type ConnectionAnalysisProps = {
  detail: HostDetail;
  alias: string;
  api: Pick<DiagnosticsApi, "effective">;
  disabled?: boolean;
};

// ConnectionAnalysis は、接続エディタの「最終的な値」のタブである。保存済みの設定から求めた値と読んだ場所を並べ、
// 押したときだけ、関係するすべての設定行（採用されたかどうかも）を sshc エンジンに尋ねる。
export function ConnectionAnalysis({ detail, alias, api, disabled = false }: ConnectionAnalysisProps) {
  const t = useTranslate();
  const [effective, setEffective] = useState<EffectiveResponse | null>(null);
  const inspection = useAsyncOperation();
  const { clearError } = inspection;

  useEffect(() => {
    setEffective(null);
    clearError();
  }, [alias, detail.file.contents, clearError]);

  async function inspect() {
    if (inspection.busy || disabled) return;
    await inspection.run(() => api.effective(alias), { apply: setEffective, describe: () => t("diag.explainFailed") });
  }

  return (
    <section aria-label={t("conn.analysisLabel")} className="flex flex-col">
      <EditorSection title={t("conn.analysisExplained")}>
        <p className={`-mt-1 mb-2 ${hintText} text-ink-faint`}>{t("conn.analysisExplainedHint")}</p>
        {/* 値も読んだ場所も、切ると見分けられない末尾（ファイル名と行番号）が消えるので、切らずに折り返す。欄が狭い間は、
            読んだ場所を値の下の行に置く。 */}
        <div className="@container/values">
          <table className="w-full text-xs">
            <tbody>
              {detail.effective.entries.map((entry, index) => (
                <tr key={`${entry.keyword}-${index}`} className="border-t border-line align-top first:border-t-0">
                  <th scope="row" className="py-1.5 pr-3 text-left font-mono font-normal text-ink-muted">{entry.keyword}</th>
                  <td className="w-full py-1.5 font-mono">
                    <span className="flex flex-col gap-x-4 gap-y-0.5 @2xl/values:flex-row">
                      <span className="min-w-0 flex-1 text-ink [overflow-wrap:anywhere]">{entry.values.join(" ")}</span>
                      <span className="min-w-0 text-ink-faint [overflow-wrap:anywhere] @2xl/values:max-w-1/2 @2xl/values:text-right">{sourceText(entry.source)}</span>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <NoticeList notices={detail.effective.notices ?? []} />
      </EditorSection>

      <EditorSection title={t("conn.analysisAuthoritative")}>
        <div className="flex flex-col gap-3">
          <Button className="self-start" busy={inspection.busy} busyLabel={t("busy.checking")} disabled={disabled} onClick={() => void inspect()}>
            {t("conn.analysisRun")}
          </Button>
          {inspection.error === "" ? null : <Notice tone="danger" onDismiss={clearError}>{inspection.error}</Notice>}

          {effective !== null && effective.executableDirectives.length > 0 ? (
            <Notice compact live={false} titleLevel={4} title={t("conn.analysisExecutableHeading")}>
              <p>{t("conn.analysisTokenWarning")}</p>
              <ul className="mt-2 flex flex-col gap-2">
                {effective.executableDirectives.map((directive) => (
                  <li key={`${directive.path}:${directive.line}:${directive.keyword}`}>
                    <p className="text-ink-muted">
                      {t("conn.checksDirectiveAt", {
                        keyword: directive.keyword,
                        path: directive.path,
                        line: directive.line,
                      })}
                    </p>
                    <pre className="whitespace-pre-wrap break-all text-xs text-ink">{directive.command}</pre>
                  </li>
                ))}
              </ul>
            </Notice>
          ) : null}

          {effective !== null && effective.sources.length > 0 ? (
            <ValueSourceTable sources={effective.sources} label={t("conn.analysisSources")} />
          ) : null}
        </div>
      </EditorSection>
    </section>
  );
}

// sourceText は、値を読んだ場所（~/.ssh からのファイルと行）である。
function sourceText(source: { path?: string; absolute?: string; line?: number }): string {
  return `${shownFilePath(source.path ?? source.absolute ?? "")}:${source.line ?? 0}`;
}
