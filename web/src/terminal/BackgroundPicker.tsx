import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { failureCode } from "../api/client";
import type { SettingsApi, TerminalBackground } from "../api/settings";
import { useEngineApis } from "../shell/engineApis";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { control, hintText, sectionHeading, sizedControl } from "../ui/form";
import { Icon } from "../ui/icons";
import { InputDialog } from "../ui/InputDialog";
import { ModalShell } from "../ui/ModalShell";
import { PanelState } from "../ui/PanelState";
import { Button, Notice } from "../ui/surface";
import { usePendingAction } from "../ui/usePendingAction";
import { defaultTint } from "./appearance";
import { BackgroundCapacity } from "./BackgroundCapacity";
import { BackgroundCard } from "./BackgroundCard";
import { BackgroundThumbnail } from "./BackgroundThumbnail";
import { ActionArea } from "../ui/ActionArea";

type BackgroundApi = Pick<SettingsApi, "terminalBackgrounds" | "addTerminalBackground" | "setTerminalBackgroundCapacity" | "renameTerminalBackground" | "deleteTerminalBackground">;

type BackgroundPickerProps = {
  // label は、何の画像を選ぶ部品か。1つの画面に2つ置くと、どちらも同じ名前のボタンを持つので、部品ごと名前を付ける。
  label: string;
  value: string;
  onChange: (next: string) => void;
  // tint と onTintChange は、画像に重ねる濃さとその変更。濃さをほかの欄で決めるときは onTintChange を渡さない。
  tint?: number | undefined;
  onTintChange?: (next: number | undefined) => void;
  unchosen: string;
  // onNameChange は、ライブラリの画像の名前が変わった（消えたなら next は空）ことを知らせる。同じライブラリから選ぶ
  // 欄がほかにあるとき、そちらの値も直せるようにする。
  onNameChange?: (previous: string, next: string) => void;
  api?: BackgroundApi;
};

const MiB = 1 << 20;

// request_body_too_large は、1 枚の絶対上限を超えた本文を engine の入口が断ったときの code。
// ユーザーにとっては background_too_large と同じ「大きすぎる」である。
const addFailureMessages: Partial<Record<string, MessageKey>> = {
  background_too_large: "terminal.backgroundTooLarge",
  request_body_too_large: "terminal.backgroundTooLarge",
  backgrounds_full: "terminal.backgroundsFull",
  not_an_image: "terminal.backgroundNotAnImage",
};

function addFailureMessage(code: string): MessageKey {
  return addFailureMessages[code] ?? "terminal.backgroundFailed";
}

// LibraryOperation は、ライブラリへの操作である。一度に一つだけ走らせ、押したボタンだけに
// 回転の印を出す。
type LibraryOperation = "add" | "capacity" | "rename" | "delete";

export function BackgroundPicker({ label, value, onChange, tint, onTintChange, unchosen, onNameChange, api: givenApi }: BackgroundPickerProps) {
  const t = useTranslate();
  // 背景の画像は、選んでいる sshc エンジン（リモートセッション）のもの。
  const engineSettings = useEngineApis().settings;
  const api = givenApi ?? engineSettings;
  const [stored, setStored] = useState<TerminalBackground[]>([]);
  const [used, setUsed] = useState(0);
  const [capacity, setCapacity] = useState(16 * MiB);
  const [capacityInput, setCapacityInput] = useState("16");
  const [problem, setProblem] = useState("");
  const [renameProblem, setRenameProblem] = useState("");
  const [renameTarget, setRenameTarget] = useState<TerminalBackground | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TerminalBackground | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [query, setQuery] = useState("");
  const library = usePendingAction<LibraryOperation>();
  const busy = library.running !== null;
  const [deleteProblem, setDeleteProblem] = useState("");
  const chooser = useRef<HTMLInputElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);

  const applyList = useCallback((listed: Awaited<ReturnType<BackgroundApi["terminalBackgrounds"]>>) => {
    setStored(listed.backgrounds);
    setUsed(listed.usedBytes);
    setCapacity(listed.capacityBytes);
    setCapacityInput(String(Math.round(listed.capacityBytes / MiB)));
  }, []);
  // 読めなかった一覧を「保存済みの画像はありません」と見せないように、読み込みの状態を持つ。
  const [libraryState, setLibraryState] = useState<"loading" | "ready" | "failed">("loading");
  const reload = useCallback(async () => {
    applyList(await api.terminalBackgrounds());
    setLibraryState("ready");
  }, [api, applyList]);
  const loadLibrary = useCallback(async () => {
    setLibraryState("loading");
    try {
      await reload();
    } catch {
      setLibraryState("failed");
    }
  }, [reload]);
  useEffect(() => { void loadLibrary(); }, [loadLibrary]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return needle === "" ? stored : stored.filter((image) => image.name.toLocaleLowerCase().includes(needle));
  }, [query, stored]);

  // どの操作も失敗をこの中で文にするので、library.start は断られても reject しない。
  async function add(file: File) {
    await library.start("add", async () => {
      setProblem("");
      try {
        const added = await api.addTerminalBackground(file.name, file);
        await reload();
        setDraft(added.name);
      } catch (error) {
        setProblem(t(addFailureMessage(failureCode(error))));
      }
    });
  }

  async function saveCapacity() {
    const next = Number(capacityInput);
    if (!Number.isSafeInteger(next) || next < 1 || next > 1024) { setProblem(t("terminal.backgroundCapacityInvalid")); return; }
    await library.start("capacity", async () => {
      setProblem("");
      try { applyList(await api.setTerminalBackgroundCapacity(next)); }
      catch { setProblem(t("terminal.backgroundCapacityFailed")); }
    });
  }

  // 削除の失敗は確認ダイアログの中に出す。ライブラリの画面はダイアログの背面にある。
  // 削除したあとで一覧を読み直せなければ、古い一覧を残さずに読み込みの失敗を出す。
  async function drop(name: string) {
    await library.start("delete", async () => {
      setDeleteProblem("");
      try {
        await api.deleteTerminalBackground(name);
      } catch {
        setDeleteProblem(t("terminal.backgroundDeleteFailed"));
        return;
      }
      if (draft === name) setDraft("");
      if (value === name) onChange("");
      onNameChange?.(name, "");
      setDeleteTarget(null);
      await loadLibrary();
    });
  }

  // 名前の変更の失敗は名前を尋ねるダイアログの中に出す。ダイアログは成功するまで閉じない。
  async function rename(nextName: string) {
    if (renameTarget === null) return;
    const previousName = renameTarget.name;
    await library.start("rename", async () => {
      setRenameProblem("");
      try {
        const renamed = await api.renameTerminalBackground(previousName, nextName);
        if (draft === previousName) setDraft(renamed.name);
        if (value === previousName) onChange(renamed.name);
        onNameChange?.(previousName, renamed.name);
        setRenameTarget(null);
        await reload();
      } catch (error) {
        setRenameProblem(failureCode(error) === "background_already_exists" ? t("terminal.backgroundRenameExists") : t("terminal.backgroundRenameFailed"));
      }
    });
  }

  const selected = stored.find((image) => image.name === value);
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-2">
      {/* The chosen image reads like a field: its name (or that there is none) in the box, the buttons beside it. */}
      <div className="flex min-w-0 items-stretch gap-2">
        <span className={`${sizedControl("w-[220px]")} flex min-w-0 shrink items-center gap-2`}>
          {selected === undefined ? null : (
            <span aria-hidden="true" className="shrink-0"><BackgroundThumbnail name={selected.name} chosen className="size-5 rounded-sm" /></span>
          )}
          <span title={selected?.name ?? unchosen} className={`truncate ${selected === undefined ? "text-ink-faint" : "text-ink"}`}>{selected?.name ?? unchosen}</span>
        </span>
        <Button ref={openButton} onClick={() => { setDraft(value); setProblem(""); setLibraryOpen(true); }}>{t("terminal.backgroundChoose")}</Button>
        {value === "" ? null : <Button onClick={() => onChange("")}>{t("terminal.backgroundClear")}</Button>}
      </div>

      {value === "" || onTintChange === undefined ? null : (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-ink-muted">{t("terminal.tintLabel")} · {tint ?? defaultTint}</span>
          <input type="range" min={0} max={100} step={5} value={tint ?? defaultTint} onChange={(event) => onTintChange(Number(event.target.value))} />
          <span className="text-xs text-ink-faint">{t("terminal.tintHint")}</span>
        </label>
      )}

      {libraryOpen ? <ModalShell
        labelledBy="terminal-background-library-heading"
        onDismiss={() => setLibraryOpen(false)}
        returnFocusRef={openButton}
        placement="sheet"
        panelClassName="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden"
      >
        <header className="flex items-center gap-3 border-b border-line bg-toolbar px-4 py-3">
          <h3 id="terminal-background-library-heading" className={`${sectionHeading} min-w-0 flex-1`}>{t("terminal.backgroundLibrary")}</h3>
          <Button onClick={() => setLibraryOpen(false)}>{t("terminal.backgroundClose")}</Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-4">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">{t("terminal.backgroundSearch")}</span>
              <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint" />
              <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} className={`${control} pl-9`} placeholder={t("terminal.backgroundSearch")} />
            </label>
            <input
              ref={chooser}
              type="file"
              className="hidden"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file !== undefined) void add(file);
              }}
            />
            <Button kind="primary" onClick={() => chooser.current?.click()} busy={library.running === "add"} busyLabel={t("busy.adding")} disabled={busy}>{t("terminal.backgroundAdd")}</Button>
          </div>
          {libraryState === "failed" ? (
            <PanelState tone="failed" title={t("terminal.backgroundLoadFailed")} action={<Button onClick={() => void loadLibrary()}>{t("shell.bootstrapRetry")}</Button>} />
          ) : libraryState === "loading" ? (
            <PanelState tone="loading" title={t("terminal.backgroundLoading")} />
          ) : filtered.length === 0 ? (
            <div className="flex min-h-48 flex-col items-center justify-center rounded-md bg-surface-subtle px-4 text-center">
              <p className="text-sm font-medium text-ink">{t("terminal.backgroundEmpty")}</p>
              <p className={`mt-1 ${hintText}`}>{t("terminal.backgroundEmptyHint")}</p>
            </div>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {filtered.map((background) => (
                <BackgroundCard
                  key={background.name}
                  background={background}
                  chosen={draft === background.name}
                  onChoose={() => setDraft(background.name)}
                  onRename={() => { setRenameProblem(""); setRenameTarget(background); }}
                  onDelete={() => { setDeleteProblem(""); setDeleteTarget(background); }}
                />
              ))}
            </ul>
          )}
          <BackgroundCapacity
            usedBytes={used}
            capacityBytes={capacity}
            capacityInput={capacityInput}
            onCapacityInputChange={setCapacityInput}
            canSave={!busy && capacityInput !== String(Math.round(capacity / MiB))}
            saving={library.running === "capacity"}
            onSave={() => void saveCapacity()}
          />
          {problem === "" ? null : <Notice tone="danger" compact>{problem}</Notice>}
        </div>
        <ActionArea placement="band" className="bg-toolbar px-4 py-3"
          start={<button data-press-shrink="" type="button" className="text-sm text-ink-muted transition-colors duration-150 hover:text-ink" onClick={() => setDraft("")}>{t("terminal.backgroundUseNone")}</button>}>
          <Button kind="primary" disabled={busy} onClick={() => { onChange(draft); setLibraryOpen(false); }}>{t("terminal.backgroundUse")}</Button>
        </ActionArea>
      </ModalShell> : null}

      {renameTarget === null ? null : (
        <InputDialog
          key={renameTarget.name}
          id="terminal-background-rename"
          heading={t("terminal.backgroundRenameHeading")}
          description={t("terminal.backgroundRenameHint")}
          label={t("terminal.backgroundRenameLabel")}
          initialValue={renameTarget.name}
          submitLabel={t("terminal.backgroundRenameSubmit")}
          busyLabel={t("busy.renaming")}
          cancelLabel={t("terminal.backgroundRenameCancel")}
          validate={(next) => next === "" ? t("terminal.backgroundRenameRequired") : ""}
          onSubmit={rename}
          onCancel={() => { setRenameProblem(""); setRenameTarget(null); }}
          error={renameProblem}
        />
      )}
      {deleteTarget === null ? null : (
        <ConfirmDialog
          id="terminal-background-delete"
          heading={t("terminal.backgroundDeleteHeading")}
          body={<p className="text-sm text-ink-muted">{t("terminal.backgroundDeleteHint", { name: deleteTarget.name })}</p>}
          confirmLabel={t("terminal.backgroundDeleteAction")}
          busyLabel={t("busy.deleting")}
          cancelLabel={t("terminal.backgroundRenameCancel")}
          onConfirm={() => drop(deleteTarget.name)}
          onCancel={() => setDeleteTarget(null)}
          busy={busy}
          error={deleteProblem}
        />
      )}
    </div>
  );
}
