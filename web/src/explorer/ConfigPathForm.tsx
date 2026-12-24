import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { control, fieldErrorText } from "../ui/form";
import { Button } from "../ui/surface";
import { literalTextEntry } from "../ui/softKeyboard";
import { useInputLostOnLock } from "../routing/useDraftAcrossLock";

// ConfigPathTask は、~/.ssh の中のパスを1つ入れて行う操作である。［ファイルを作成］と「…」のメニューから始める。
export type ConfigPathTask = "createFile" | "createDirectory" | "deleteDirectory" | "rename";

const taskTexts: Record<ConfigPathTask, { label: MessageKey; submit: MessageKey; busy: MessageKey; note: MessageKey }> = {
  createFile: { label: "explorer.newFilePath", submit: "explorer.submitCreate", busy: "busy.creating", note: "explorer.newFileNote" },
  createDirectory: { label: "explorer.directoryPath", submit: "explorer.submitCreate", busy: "busy.creating", note: "explorer.createDirectoryNote" },
  deleteDirectory: { label: "explorer.directoryPath", submit: "explorer.submitDelete", busy: "busy.deleting", note: "explorer.deleteDirectoryNote" },
  rename: { label: "explorer.renameTo", submit: "explorer.submitRename", busy: "busy.renaming", note: "explorer.renameNote" },
};

// ConfigPathForm は、開いているファイルの見出しの下に開く、パスを入れる欄である。入力のために画面を
// ふさがないよう、ダイアログにはしない。
export function ConfigPathForm({
  task,
  path,
  currentPath,
  problem,
  submitting,
  busy,
  onPathChange,
  onSubmit,
  onCancel,
}: {
  task: ConfigPathTask;
  path: string;
  // currentPath は、名前を変えるファイルのいまのパスである。欄の薄い字に出し、同じパスへは変えさせない。
  currentPath: string;
  // problem は、入力したパスが ~/.ssh の外を指しているときに欄の下へ出す理由である。
  problem: string;
  submitting: boolean;
  // busy は、SSH Config のどれかの操作を待っている間である。終わるまでボタンを止める。
  busy: boolean;
  onPathChange: (path: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const t = useTranslate();
  const texts = taskTexts[task];
  useInputLostOnLock(path !== "");
  const unchanged = path.trim() === "" || (task === "rename" && path.trim() === currentPath);
  return (
    <form
      className="mb-3 flex flex-col gap-2 rounded-inset bg-well px-3.5 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!unchanged && !busy) onSubmit();
      }}
    >
      <label htmlFor="config-path" className="text-ui font-medium text-ink">{t(texts.label)}</label>
      <div className="flex flex-wrap justify-end gap-2">
        <input {...literalTextEntry}
          id="config-path"
          autoFocus
          value={path}
          onChange={(event) => onPathChange(event.target.value)}
          // oxlint-disable-next-line sshc/no-literal-ui-text -- パスの入力例で、どの言語でも同じ
          placeholder={task === "rename" ? currentPath : "conf.d/30-lab.conf"}
          aria-invalid={problem === "" ? undefined : true}
          aria-describedby={problem === "" ? "config-path-note" : "config-path-problem config-path-note"}
          className={`${control} min-h-10 basis-full font-mono sm:min-w-48 sm:flex-1 sm:basis-0 md:min-h-0`}
        />
        <Button className="min-h-10 md:min-h-0" onClick={onCancel}>{t("explorer.cancelPathTask")}</Button>
        <Button type="submit" kind={task === "deleteDirectory" ? "danger" : "primary"} className="min-h-10 md:min-h-0" busy={submitting} busyLabel={t(texts.busy)} disabled={unchanged || busy}>
          {t(texts.submit)}
        </Button>
      </div>
      {problem === "" ? null : <p id="config-path-problem" role="alert" className={fieldErrorText}>{problem}</p>}
      <p id="config-path-note" className="text-xs leading-[18px] text-ink-faint">{t(texts.note)}</p>
    </form>
  );
}
