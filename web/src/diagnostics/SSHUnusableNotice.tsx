import { useTranslate } from "../i18n/context";
import { configDiagnosticPlace, describeConfigDiagnostic, type ConfigDiagnostic } from "../sshconfig/configDiagnostics";
import { Notice } from "../ui/surface";
import { describeComplexity } from "./diagnosticLabels";
import { relativeConfigPath } from "./relativeConfigPath";

// SSHUnusableNotice は、直すまで ssh コマンドを使用できない設定の誤りを、直す行とともに出す。1つの行の誤りで、ほかの
// 接続先も含めて全部つながらなくなるので、設定ファイルの一覧の下ではなくページの上に置く。
export function SSHUnusableNotice({ diagnostics, rootConfig }: { diagnostics: readonly ConfigDiagnostic[]; rootConfig: string }) {
  const t = useTranslate();
  if (diagnostics.length === 0) return null;
  return (
    <Notice tone="danger" title={t("diag.sshUnusable")}>
      <ul className="mt-1 flex max-h-56 flex-col gap-1 overflow-y-auto">
        {diagnostics.map((diagnostic, index) => {
          const shown = { ...diagnostic, path: relativeConfigPath(rootConfig, diagnostic.path ?? "") };
          return (
            <li key={`${configDiagnosticPlace(diagnostic)}-${index}`} className="[overflow-wrap:anywhere]">
              {/* 綴りの誤りの文は、この知らせの見出しと同じことを続けて言うので、行と場所だけにする。 */}
              {diagnostic.code === "unknown_directive" ? (
                <>
                  <span className="text-ink">{describeComplexity(t, { code: diagnostic.code, detail: diagnostic.detail ?? "" })}</span>
                  <span className="ml-2 font-mono text-xs">{configDiagnosticPlace(shown)}</span>
                </>
              ) : <span className="text-ink">{describeConfigDiagnostic(t, shown)}</span>}
            </li>
          );
        })}
      </ul>
    </Notice>
  );
}
