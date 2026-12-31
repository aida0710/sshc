import { tagClass } from "../ui/Tag";
import type { ConflictReport, DiffLine, EffectiveChange, FileDiff, SavePreview } from "../api/config";
import { ConfigDiagnosticList } from "../sshconfig/ConfigDiagnosticList";
import type { Problem } from "../api/client";
import { useTranslate } from "../i18n/context";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import { Notice as Band } from "../ui/surface";
import { splitEffectiveChanges } from "./effectiveChanges";
import { NoticeList } from "./NoticeList";
import { hintText, sectionHeading } from "../ui/form";

function DiffView({ lines }: { lines: DiffLine[] }) {
  return (
    <pre className="max-h-72 overflow-auto rounded-lg bg-tree p-3 font-mono text-xs leading-5">
      {lines.map((line, index) => (
        <div
          key={`${line.op}-${line.oldLine ?? 0}-${line.newLine ?? 0}-${index}`}
          className={
            line.op === "insert" ? "text-live" : line.op === "delete" ? "text-danger" : "text-ink-muted"
          }
        >
          {`${line.op === "insert" ? "+" : line.op === "delete" ? "-" : " "} ${line.text}`}
        </div>
      ))}
    </pre>
  );
}

function FileDiffView({ diff }: { diff: FileDiff }) {
  const t = useTranslate();
  return (
    <section className="flex flex-col gap-1">
      <h4 className="text-xs font-semibold text-ink-muted">
        {diff.path}
        {diff.created === true ? t("preview.newFile") : ""}
      </h4>
      {diff.truncated === true ? (
        <p className="text-xs text-notice-ink">{t("preview.tooLarge")}</p>
      ) : null}
      <DiffView lines={diff.lines} />
    </section>
  );
}

// ResolvedSettingsView は、保存で変わる、接続先1つの最終的な設定値である。
function ResolvedSettingsView({ alias, changes }: { alias: string; changes: readonly EffectiveChange[] }) {
  const t = useTranslate();
  const { valueChanges, sourceMoves } = splitEffectiveChanges(changes, t);
  const shownValues = (values: readonly string[]) => values.join(", ") || t("preview.unset");
  return (
    <section className="flex flex-col gap-1">
      <h4 className="text-xs font-semibold text-ink-muted">{t("preview.explainedFor", { alias })}</h4>
      <ul className="text-xs text-ink-muted [overflow-wrap:anywhere]">
        {valueChanges.map((change) => (
          <li key={change.keyword}>{`${change.keyword}: ${shownValues(change.before)} → ${shownValues(change.after)}`}</li>
        ))}
        {sourceMoves.map(({ before, after, keywords }) => (
          <li key={`${before}\n${after}`}>{t("preview.onlySourceChanged", { keywords: keywords.join(", "), before, after })}</li>
        ))}
      </ul>
    </section>
  );
}

export function SavePreviewPanel({
  preview,
  conflict,
  problem,
  problemMessage,
  onDismissProblem,
}: {
  preview: SavePreview | null;
  conflict: ConflictReport | null;
  problem: Problem | null;
  // problemMessage は、断られた理由を画面のほうがよく知っているときの文。無ければ problem の code から決める。
  problemMessage?: string;
  // onDismissProblem は、断られた理由を消す。理由に付くディスク上の変更との比べと診断も、いっしょに消える。
  onDismissProblem?: (() => void) | undefined;
}) {
  const t = useTranslate();
  // 書き込んだものも、断られた理由も無いうちは何も出さない。いつも出ていると、済んだことのない操作の
  // 説明が画面に残り続ける。
  if (preview === null && conflict === null && problem === null) return null;
  return (
    <section aria-labelledby="preview-heading" className="flex flex-col gap-3 border-t border-line pt-5">
      <div className="flex items-center justify-between gap-3">
        <h3 id="preview-heading" className={sectionHeading}>{t("preview.heading")}</h3>
        {preview === null ? null : (
          <span className={tagClass("neutral")}>
            {preview.diffs.length}
          </span>
        )}
      </div>

      {problem === null ? null : (
        <Band tone="danger" onDismiss={onDismissProblem}>{problemMessage ?? saveProblemMessage(problem, t)}</Band>
      )}

      {problem?.diagnostics === undefined ? null : <ConfigDiagnosticList diagnostics={problem.diagnostics} />}

      {conflict === null ? null : (
        <div className="flex flex-col gap-2">
          <h4 className="text-xs font-semibold text-ink-muted">{t("preview.changedOnDisk")}</h4>
          <DiffView lines={conflict.externalChange} />
          <h4 className="text-xs font-semibold text-ink-muted">{t("preview.pendingChange")}</h4>
          <DiffView lines={conflict.localChange} />
          <p className={hintText}>{t("preview.mergeByHand")}</p>
        </div>
      )}

      {preview === null ? null : (
        <div className="flex flex-col gap-3">
          {preview.diffs.map((diff) => (
            <FileDiffView key={diff.path} diff={diff} />
          ))}
          {/* エンジンは、変化の無い接続先も changes を空にして返す。 */}
          {(preview.effective ?? []).filter(({ changes }) => changes.length > 0).map(({ alias, changes }) => (
            <ResolvedSettingsView key={alias} alias={alias} changes={changes} />
          ))}
          <NoticeList notices={preview.notices ?? []} />
        </div>
      )}
    </section>
  );
}
