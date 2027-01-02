import { useId, useState } from "react";
import type { PendingFileState } from "../api/config";
import type { Problem } from "../api/client";
import { toProblem } from "../api/guards";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import { Tag, type TagTone } from "../ui/Tag";
import { restorableFileName } from "./historyLabels";

// fileStates は、ファイルの現在の状態の名前。変更前とも変更後とも違うものと読めないものを、目に付く色にする。
const fileStates: Record<PendingFileState["state"], { label: MessageKey; tone: TagTone }> = {
  before: { label: "history.discard.stateBefore", tone: "neutral" },
  after: { label: "history.discard.stateAfter", tone: "neutral" },
  changed: { label: "history.discard.stateChanged", tone: "warn" },
  unreadable: { label: "history.discard.stateUnreadable", tone: "warn" },
};

// DiscardChangeDialog は、中断した変更の記録を破棄する前に、どのファイルがどの状態で残るかを確かめる。onDiscard が
// 失敗したら、閉じずに理由を出す。
export function DiscardChangeDialog({ files, onDiscard, onDismiss }: {
  files: readonly PendingFileState[];
  onDiscard: () => Promise<void>;
  onDismiss: () => void;
}) {
  const t = useTranslate();
  const headingId = useId();
  const filesId = useId();
  const [problem, setProblem] = useState<Problem | null>(null);

  async function discard() {
    setProblem(null);
    try {
      await onDiscard();
    } catch (error) {
      setProblem(toProblem(error));
    }
  }

  return (
    <ConfirmDialog
      id={headingId}
      heading={t("history.discard.heading")}
      body={(
        <>
          <p className="text-sm text-ink-muted">{t("history.discard.body")}</p>
          <div>
            <p id={filesId} className="mb-1.5 text-xs text-ink-muted">{t("history.discard.files")}</p>
            {/* 多いときはこの中だけをスクロールするので、キーボードで送れるようにフォーカスを受ける。 */}
            <ul aria-labelledby={filesId} tabIndex={0} className="max-h-48 overflow-y-auto rounded-md border border-line">
              {files.map((file) => <FileStateRow key={file.path} file={file} />)}
            </ul>
          </div>
        </>
      )}
      confirmLabel={t("history.discard.confirm")}
      busyLabel={t("busy.discarding")}
      cancelLabel={t("history.discard.cancel")}
      onConfirm={discard}
      onCancel={onDismiss}
      error={problem === null ? "" : saveProblemMessage(problem, t)}
    />
  );
}

function FileStateRow({ file }: { file: PendingFileState }) {
  const t = useTranslate();
  const { label, tone } = fileStates[file.state];
  const name = restorableFileName(file.path, t);
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-line px-2.5 py-1.5 [&+&]:border-t">
      <span className="min-w-0 font-mono text-xs text-ink [overflow-wrap:anywhere]">
        {file.target === undefined ? name : t("history.discard.moved", { from: name, to: restorableFileName(file.target, t) })}
      </span>
      <Tag tone={tone}>{t(label)}</Tag>
    </li>
  );
}
