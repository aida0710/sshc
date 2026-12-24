import { useId, useRef, useState } from "react";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { ModalShell } from "../ui/ModalShell";
import { Button, Notice } from "../ui/surface";
import { inspectTerminalPaste, removeFinalTerminalLineBreak, type TerminalPasteRisk } from "./pasteGuard";
import { ActionArea } from "../ui/ActionArea";
import { useInputLostOnLock } from "../routing/useDraftAcrossLock";

const riskMessageKeys = {
  "line-break": "terminal.pasteRiskLineBreak",
  "control-character": "terminal.pasteRiskControl",
  "bidirectional-control": "terminal.pasteRiskBidirectional",
} as const satisfies Record<TerminalPasteRisk, MessageKey>;

export function TerminalPasteDialog({
  target,
  text,
  onCancel,
  onPaste,
}: {
  target: string;
  text: string;
  onCancel: () => void;
  onPaste: (text: string) => void;
}) {
  const t = useTranslate();
  const [draft, setDraft] = useState(text);
  useInputLostOnLock(draft !== text);
  const inspection = inspectTerminalPaste(draft);
  const cancel = useRef<HTMLButtonElement>(null);
  const headingId = useId();
  const descriptionId = useId();
  return (
    <ModalShell
      labelledBy={headingId}
      describedBy={descriptionId}
      onDismiss={onCancel}
      initialFocusRef={cancel}
      panelClassName="flex max-h-[90dvh] overflow-y-auto w-full max-w-2xl flex-col gap-3 p-4"
    >
      <h2 id={headingId} className="text-base font-semibold text-ink">
        {t("terminal.pasteHeading", { target })}
      </h2>
      <p id={descriptionId} className="text-sm text-ink-muted">
        {t("terminal.pasteDescription", { lines: String(inspection.lineCount) })}
      </p>
      <Notice live={false}>
        <ul className="list-disc space-y-1 pl-5">
          {inspection.risks.map((risk) => <li key={risk}>{t(riskMessageKeys[risk])}</li>)}
        </ul>
      </Notice>
      <label className="flex flex-col gap-1 text-sm text-ink">
        {t("terminal.pasteEdit")}
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          rows={6}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          className="w-full resize-y rounded-md border border-control-line bg-control p-3 font-mono text-xs"
        />
      </label>
      {/* 双方向制御文字があると、編集欄は送る文字と違う順に描かれる。見える形にした見本を最初から開いておく。 */}
      <details open={inspection.risks.includes("bidirectional-control")} className="overflow-hidden rounded-md border border-control-line bg-control">
        <DisclosureSummary className="px-3 py-2 text-sm text-ink-muted hover:text-ink sshc-focus-inset">
          <span>{t("terminal.pastePreview")}</span>
        </DisclosureSummary>
        <pre
          aria-label={t("terminal.pastePreview")}
          className="max-h-64 overflow-auto whitespace-pre-wrap break-all border-t border-control-line p-3 font-mono text-xs text-ink"
        >
          {inspection.preview}
        </pre>
        {inspection.previewTruncated ? (
          <p className="border-t border-control-line px-3 py-2 text-xs text-ink-muted">{t("terminal.pastePreviewTruncated")}</p>
        ) : null}
      </details>
      <p className="text-xs font-medium text-ink-muted">{t("terminal.pasteNotSent")}</p>
      <ActionArea placement="inline">
        <Button ref={cancel} onClick={onCancel}>{t("terminal.pasteCancel")}</Button>
        {inspection.endsWithLineBreak ? (
          <Button kind="primary" onClick={() => onPaste(removeFinalTerminalLineBreak(draft))}>
            {t("terminal.pasteWithoutFinalLineBreak")}
          </Button>
        ) : null}
        <Button kind="danger" onClick={() => onPaste(draft)}>{t("terminal.pasteSend")}</Button>
      </ActionArea>
    </ModalShell>
  );
}
