import { useId } from "react";
import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { ModalShell } from "../ui/ModalShell";
import { PathText } from "../ui/PathText";
import { Button, Notice } from "../ui/surface";
import { loadMonacoEditor } from "../editor/loadMonacoEditor";
import { connectionName } from "./connectionName";
import type { SFTPTextEditorModel } from "./useSFTPTextEditor";
import { PanelState } from "../ui/PanelState";
import { CodeSuspense } from "../ui/CodeSuspense";
import { lazyWithPreload } from "../ui/lazyWithPreload";
import { PreviewIconButton } from "./PreviewIconButton";

const MonacoEditor = lazyWithPreload(() => loadMonacoEditor().then(({ MonacoEditor }) => ({ default: MonacoEditor })));

export function SFTPTextEditor({ editor, busy = false }: {
  editor: SFTPTextEditorModel;
  // Anything else the pane is doing that should hold writing the file (Save
  // and Overwrite).
  busy?: boolean;
}) {
  const t = useTranslate();
  const id = useId();
  const { opened, contents, setContents, dirty, problem, confirming, leaving } = editor;
  // 同じパスのファイルはほかの接続先にもあるので、どの接続先のファイルかを必ず添える。
  const location = `${connectionName(t, editor.alias)}:${opened?.entry.path ?? ""}`;
  const writeDisabled = busy || editor.busy || !dirty;
  return (
    <>
      {opened === null ? null : (
        <ModalShell
          labelledBy={`${id}-editor`}
          onDismiss={editor.dismiss}
          layout="bands"
          panelClassName="h-[min(52rem,calc(100dvh-2rem))] w-full max-w-6xl"
        >
          <div className="flex items-center gap-2 border-b border-line bg-toolbar px-3 py-2">
            {/* dialog-heading-exempt: 見出しはファイルの場所で、保存と状態の欄と並ぶ道具の帯に、1行で収める。 */}
            <h2 id={`${id}-editor`} title={location} className="min-w-0 grow font-mono text-sm font-medium"><PathText path={location} /></h2>
            {/* 保存を待っている間は、隣の［保存］が「保存中…」と言うので、ここには何も出さない。 */}
            <span role="status" className="shrink-0 text-xs text-ink-muted">{editor.saving ? "" : dirty ? t("sftp.unsaved") : editor.saved ? t("sftp.editorSaved") : ""}</span>
            <Button busy={editor.saving} busyLabel={t("busy.saving")} disabled={writeDisabled} className="shrink-0" onClick={() => void editor.save()}>{t("sftp.save")}</Button>
            <PreviewIconButton icon="close" label={t("sftp.close")} onClick={editor.dismiss} />
          </div>
          {problem === null ? null : (
            <div className="border-b border-line px-3 py-2">
              <Notice
                tone="danger"
                actions={problem.conflict ? (
                  <>
                    <Button small disabled={editor.busy} onClick={editor.requestReload}>{t(editor.local ? "sftp.editorLocalReload" : "sftp.editorReload")}</Button>
                    <Button small disabled={writeDisabled} onClick={() => void editor.requestOverwrite()}>{t("sftp.editorOverwrite")}</Button>
                  </>
                ) : undefined}
              >
                {problem.message}
              </Notice>
            </div>
          )}
          <div className="min-h-0 flex-1">
            <CodeSuspense fallback={<PanelState tone="loading" title={t("sftp.editorLoading")} className="h-full" />}>
              <MonacoEditor path={opened.entry.path} value={contents} onChange={setContents} onSave={() => { if (!writeDisabled) void editor.save(); }} readOnly={editor.busy} initialLine={editor.initialLine} />
            </CodeSuspense>
          </div>
        </ModalShell>
      )}
      {confirming === null ? null : (
        <ConfirmDialog
          id={`${id}-discard`}
          heading={t(confirming === "close" ? "sftp.editorCloseHeading" : editor.local ? "sftp.editorLocalReloadHeading" : "sftp.editorReloadHeading")}
          body={<p className="text-sm text-ink-muted">{t("sftp.leaveBody", { path: location })}</p>}
          confirmLabel={t(confirming === "close" ? "sftp.editorCloseDiscard" : "sftp.editorReloadDiscard")}
          busyLabel={null}
          cancelLabel={t("sftp.leaveStay")}
          onConfirm={confirming === "close" ? editor.close : () => void editor.reload()}
          onCancel={editor.keepEditing}
        />
      )}
      {editor.confirmingOverwrite ? (
        <ConfirmDialog
          id={`${id}-overwrite`}
          heading={t(editor.local ? "sftp.editorLocalOverwriteHeading" : "sftp.editorOverwriteHeading")}
          body={(
            <>
              <p className="text-sm text-ink-muted">{t(editor.local ? "sftp.editorLocalOverwriteBody" : "sftp.editorOverwriteBody", { path: location })}</p>
              {/* Says why Overwrite cannot be pressed yet: over a slow route the read can take seconds. */}
              {editor.readingOverwriteRevision ? <PanelState layout="line" tone="loading" title={t(editor.local ? "sftp.editorLocalOverwriteReading" : "sftp.editorOverwriteReading")} /> : null}
            </>
          )}
          confirmLabel={t("sftp.editorOverwrite")}
          busyLabel={null}
          cancelLabel={t("sftp.cancel")}
          confirmDisabled={editor.readingOverwriteRevision}
          onConfirm={() => void editor.overwrite()}
          onCancel={editor.cancelOverwrite}
        />
      ) : null}
      {leaving === null ? null : (
        <ConfirmDialog
          id={`${id}-leave`}
          heading={t("sftp.leaveHeading")}
          body={<p className="text-sm text-ink-muted">{t("sftp.leaveBody", { path: location })}</p>}
          confirmLabel={t("sftp.leaveDiscard")}
          busyLabel={null}
          cancelLabel={t("sftp.leaveStay")}
          onConfirm={editor.discardAndLeave}
          onCancel={editor.stay}
        />
      )}
    </>
  );
}
