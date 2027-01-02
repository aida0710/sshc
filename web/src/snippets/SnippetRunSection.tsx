import { useState, type ReactNode } from "react";
import { ConnectionChecklist } from "../connections/ConnectionChecklist";
import { useTranslate } from "../i18n/context";
import { PageSection } from "../ui/page";
import { Button } from "../ui/surface";
import type { Job, Preview } from "./api";
import { snippetProblemLabelKey, snippetStatusLabelKey } from "./snippetLabels";
import { codeBlock, fieldErrorText, fieldNoticeText } from "../ui/form";

// maxRunTargets は、1回の実行で選べる接続先の数。sshcエンジンの上限（internal/snippets の MaxTargets）と同じ。
const maxRunTargets = 64;

// SnippetRunSection は、開いているスニペットを選んだホストでまとめて実行する節である。実行の前に、
// ホストごとに展開したコマンドとルートを確認させ、実行中と終わった後はホストごとの出力を並べる。
export function SnippetRunSection({
  aliases,
  targets,
  preview,
  job,
  previewing,
  running,
  cancelling,
  busy,
  startFailure = null,
  cancelFailure = null,
  onTargetsChange,
  onPreview,
  onRun,
  onCancel,
}: {
  aliases: string[];
  targets: string[];
  preview: Preview | null;
  job: Job | null;
  previewing: boolean;
  running: boolean;
  cancelling: boolean;
  // busy は、このページのどれかの操作を待っている間である。終わるまでボタンを止める。
  busy: boolean;
  // startFailure は、確認か実行を断られた理由の知らせである。断られた確認は消えるので、どちらも［実行内容を確認］の下に出す。
  startFailure?: ReactNode;
  // cancelFailure は、中止できなかった理由の知らせで、［中止］の下に出す。
  cancelFailure?: ReactNode;
  onTargetsChange: (targets: string[]) => void;
  onPreview: () => void;
  onRun: () => void;
  onCancel: (jobId: string) => void;
}) {
  const t = useTranslate();
  const [query, setQuery] = useState("");
  const tooMany = targets.length > maxRunTargets;
  return (
    <PageSection heading={t("snippets.runHeading")} meta={t("snippets.targets")}>
      <ConnectionChecklist
        aliases={aliases}
        selected={targets}
        query={query}
        searchLabel={t("snippets.targetSearch")}
        searchPlaceholder={t("snippets.targetSearch")}
        emptyHint={t("snippets.noTargets")}
        disabled={busy}
        onSelectedChange={onTargetsChange}
        onQueryChange={setQuery}
      />
      {tooMany ? <p role="status" className={`mt-3 ${fieldErrorText}`}>{t("snippets.tooManyTargets", { count: maxRunTargets })}</p> : null}
      <Button className="mt-3" busy={previewing} busyLabel={t("busy.checking")} disabled={busy || targets.length === 0 || tooMany} onClick={onPreview}>
        {t("snippets.preview")}
      </Button>
      {startFailure}
      {preview === null ? null : (
        <section className="mt-4 min-w-0 rounded-inset bg-notice p-4">
          <h4 className="text-sm font-semibold">{t("snippets.confirm")}</h4>
          {preview.targets.map((target) => (
            <div key={target.targetId} className="mt-2">
              <p className="text-xs font-medium">
                {target.target.alias} · {target.target.user}@{target.target.hostName}:{target.target.port}
              </p>
              {(target.target.route ?? []).map((hop, index) => (
                <p key={`${hop.alias}-${index}`} className="mt-1 break-all text-xs text-ink-muted">
                  {index + 1}. {hop.user}@{hop.hostName}:{hop.port}
                  {/* oxlint-disable-next-line sshc/no-literal-ui-text -- ssh_config のキーワードで、どの言語でも同じ */}
                  {hop.proxyCommand === undefined || hop.proxyCommand === "" ? "" : ` · ProxyCommand: ${hop.proxyCommand}`}
                </p>
              ))}
              <pre className={`mt-1 ${codeBlock}`}>{target.command}</pre>
            </div>
          ))}
          <Button kind="primary" className="mt-3" busy={running} busyLabel={t("busy.running")} disabled={busy} onClick={onRun}>
            {t("snippets.run")}
          </Button>
        </section>
      )}
      {job === null ? null : (
        <section className="mt-4 border-t border-line pt-4">
          <div className="flex items-center">
            <h4 className="grow text-sm font-semibold">
              {t("snippets.results")} · {t(snippetStatusLabelKey(job.status))}
            </h4>
            {job.status === "running" ? ( // busy-label-exempt: ［中止］は「〇〇中」の形にならないので、文言を替えず回る印だけを添える（2026-11-25 ユーザーが決めた）。
              <Button busy={cancelling} busyLabel={null} disabled={busy} onClick={() => onCancel(job.id)}>
                {t("snippets.cancel")}
              </Button>
            ) : null}
          </div>
          {cancelFailure}
          {job.results.map((result) => {
            const problemKey = result.status === "failed" ? snippetProblemLabelKey(result.problem) : undefined;
            return (
              <div key={result.targetId} className="mt-3">
                <p className="text-xs font-medium">
                  {result.alias} · {t(snippetStatusLabelKey(result.status))}
                  {result.exitCode === undefined ? "" : ` (${result.exitCode})`}
                  {problemKey ? ` · ${t(problemKey)}` : ""}
                </p>
                {result.stdout ? (
                  <pre className={`mt-1 max-h-40 ${codeBlock}`}>{result.stdout}</pre>
                ) : null}
                {result.stderr ? (
                  <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-danger/10 p-2 text-xs text-danger">{result.stderr}</pre>
                ) : null}
                {result.truncated ? <p className={`mt-1 ${fieldNoticeText}`}>{t("snippets.outputTruncated")}</p> : null}
              </div>
            );
          })}
        </section>
      )}
    </PageSection>
  );
}
