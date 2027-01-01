import { useSftpTransferManager } from "./useSftpTransferManager";
import { useEngineApis } from "../shell/engineApis";
import { useState } from "react";
import { failureCode } from "../api/client";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { localMutationProblemText, sftpProblemText } from "./sftpProblemText";
import { clipboard } from "../ui/clipboard";
import { useToast } from "../ui/useToast";
import { type RemoteEntry } from "./api";
import { parentRowKey, type SFTPEntryListModel } from "./useSFTPEntryList";
import { remoteJoin as join, remoteParentOf as parentOf, type SFTPSource } from "./sftpSource";
import { startsAtHome } from "./remotePathInput";
import type { SFTPBrowserModel } from "./useSFTPBrowser";

type SFTPInputChange =
  | { kind: "mkdir" }
  | { kind: "createFile" }
  | { kind: "duplicate"; entry: RemoteEntry }
  | { kind: "moveTo"; entries: RemoteEntry[] }
  | { kind: "rename"; entry: RemoteEntry };

// 名前の入力のダイアログは、開いたときにペインが見せていた接続先を持つ。ダイアログが指す項目は
// その接続先の一覧のもので、ほかの接続先では別のものを指してしまう。
type SFTPInputIntent = SFTPInputChange & { source: SFTPSource };

// Everything that changes entries on a host: creating, renaming, moving,
// copying and deleting, with the state of the dialogs that ask
// for a name or a confirmation (drawn by SFTPEntryActionDialogs), and the
// one-step undo for the changes that have one.
// Delete has no undo on purpose: SFTP has no trash, so offering one would be
// a lie.
export function useSFTPEntryActions({
  browser,
  list,
  refreshAfterChange,
  onQueueOpen,
  onInteract,
}: {
  browser: SFTPBrowserModel;
  // Only the selection and the focus request: the list's keyboard and row
  // handling stay its own.
  list: Pick<SFTPEntryListModel,
    "selectedEntries" | "selectedEntry" | "rowKeys" | "setSelectedPaths" | "focusAfterReload" | "cancelPendingFocus">;
  // Re-reads whatever the rows currently show, which is the search results
  // rather than a directory while a search is open.
  refreshAfterChange: () => Promise<unknown>;
  onQueueOpen: () => void;
  // Called before a dialog opens, so that an open menu can close.
  onInteract?: () => void;
}) {
  const sftpTransferManager = useSftpTransferManager();
  const { sftp: { files: sftpApi } } = useEngineApis();
  const t = useTranslate();
  const showToast = useToast();
  const { alias, path, source, setProblem } = browser;
  const generation = browser.generation;
  const { selectedEntries, selectedEntry, rowKeys, setSelectedPaths, focusAfterReload, cancelPendingFocus } = list;
  const [acting, setActing] = useState(false);
  const [inputIntent, setInputIntent] = useState<SFTPInputIntent | null>(null);
  // Why the change asked for in the name dialog did not go through. It is shown
  // in the dialog, which stays open so that the name can be fixed and sent again.
  const [inputProblem, setInputProblem] = useState("");
  const [deleteIntent, setDeleteIntent] = useState<{
    entries: RemoteEntry[]; source: SFTPSource; path: string; isCurrent: () => boolean;
  } | null>(null);
  const deleting = deleteIntent?.entries ?? null;
  const [deleteProblem, setDeleteProblem] = useState("");
  // What the last change was, and how to put it back.
  const [undo, setUndo] = useState<{ label: string; run: () => Promise<void> } | null>(null);

  function problemText(error: unknown, fallback: MessageKey = "sftp.problem.failed"): string {
    return source?.local ? localMutationProblemText(t, error, fallback) : sftpProblemText(t, error, fallback);
  }

  function report(error: unknown, fallback: MessageKey = "sftp.problem.failed") {
    setProblem(problemText(error, fallback));
  }

  // The offer stands until the next thing happens. A timer would take it away
  // exactly while the user is deciding whether they meant it.
  function offerUndo(label: string, run: () => Promise<void>) {
    setUndo({
      label,
      run: async () => {
        setUndo(null);
        try {
          await run();
        } catch (error) {
          report(error);
        }
      },
    });
  }

  // Makes a change asked for in the name dialog. The dialog waits while the
  // change is made and shows why it failed. Once the change is made the dialog
  // closes, and afterChange brings the pane up to date; a problem there is the
  // pane's, since the change itself went through.
  async function changeFromDialog<T>({ change, afterChange }: {
    change: () => Promise<T>;
    afterChange: (result: T) => Promise<void> | void;
  }) {
    setActing(true);
    setInputProblem("");
    setProblem("");
    let result: T;
    try {
      result = await change();
    } catch (error) {
      setInputProblem(problemText(error));
      setActing(false);
      return;
    }
    setInputIntent(null);
    try {
      await afterChange(result);
    } catch (error) {
      report(error);
    } finally {
      setActing(false);
    }
  }

  function makeDirectory(target: SFTPSource, name: string) {
    const isCurrent = generation.observe();
    const targetAlias = alias;
    const targetPath = path;
    return changeFromDialog({
      change: () => target.mkdir(targetPath, name),
      afterChange: async () => {
        if (!isCurrent()) return;
        focusAfterReload(target.join(targetPath, name));
        await browser.load(targetPath, { alias: targetAlias });
      },
    });
  }

  function makeEmptyFile(name: string) {
    const isCurrent = generation.observe();
    const targetAlias = alias;
    const targetPath = path;
    const createdPath = join(targetPath, name);
    return changeFromDialog({
      change: () => sftpApi.createEmptyFile(targetAlias, createdPath),
      afterChange: async () => {
        if (!isCurrent()) return;
        focusAfterReload(createdPath);
        await browser.load(targetPath, { alias: targetAlias });
      },
    });
  }

  function rename(target: SFTPSource, entry: RemoteEntry, name: string) {
    const isCurrent = generation.observe();
    const place = { alias, path };
    const renamed = target.join(target.parentOf(entry.path), name);
    return changeFromDialog({
      change: () => target.rename(entry, name),
      afterChange: async (updated) => {
        if (!isCurrent()) return;
        focusAfterReload(renamed);
        await refreshAfterChange();
        // 読み直しを待つあいだにペインが移っていたら、移った先に元の場所の［取り消す］を出さない。
        if (!browser.shows(place)) return;
        offerUndo(t("sftp.renamedTo", { name }), async () => {
          await target.rename({ ...entry, path: renamed, name, revision: updated?.revision ?? entry.revision }, entry.name);
          // 取り消しを待つあいだにペインが移っていたら、移った先の表示のままにする。元の接続先の一覧を出すと、その行への
          // 操作が、移った先の接続先の同じパスに届く。
          if (!browser.shows(place)) return;
          focusAfterReload(entry.path);
          await refreshAfterChange();
        });
      },
    });
  }

  function queuedText(entries: RemoteEntry[], operation: "copy" | "move"): string {
    const name = entries[0]?.name ?? "";
    if (operation === "copy") return t("sftp.duplicateQueued", { name });
    return entries.length === 1 ? t("sftp.moveQueued", { name }) : t("sftp.moveQueuedCount", { count: entries.length });
  }

  // A copy or a move runs as a job in the transfer manager. Once it is queued
  // the dialog has closed and the rows have not changed yet, so a toast says
  // that the job was taken.
  function queueRemoteOperation(entries: RemoteEntry[], operation: "copy" | "move", destination: (entry: RemoteEntry) => string) {
    return changeFromDialog({
      change: () => sftpTransferManager.addRemoteTransfers(entries.map((entry) => ({
        sourceAlias: alias,
        sourcePath: entry.path,
        targetAlias: alias,
        targetPath: destination(entry),
        kind: entry.type === "directory" ? "folder" : "file",
        name: entry.name,
        totalBytes: entry.type === "file" ? entry.size : -1,
      })), operation),
      afterChange: () => {
        setSelectedPaths(new Set());
        showToast(queuedText(entries, operation), { tone: "success" });
      },
    });
  }

  // A destination typed from ~ is listed first: the listing answers with the
  // absolute path a transfer needs, and proves the directory is there.
  async function moveEntriesTo(target: SFTPSource, entries: RemoteEntry[], typed: string) {
    let directory = typed;
    if (startsAtHome(typed)) {
      setInputProblem("");
      try {
        directory = (await target.list(typed)).path;
      } catch (error) {
        setInputProblem(failureCode(error) === "invalid_request" ? t("sftp.pathCannotOpen") : problemText(error));
        return;
      }
    }
    await queueRemoteOperation(entries, "move", (entry) => join(directory, entry.name));
  }

  // ペインの接続先が、ダイアログの求める変更を今も受け付けるか。メニューは受け付ける変更だけを出すが、
  // 開いたままのダイアログが、そのあとで受け付けなくなった接続先に対して操作しないようにする。
  function sourceTakes(intent: SFTPInputIntent): boolean {
    const can = source?.can;
    if (can === undefined) return false;
    switch (intent.kind) {
      case "mkdir": return can.createDirectory;
      case "createFile":
      case "duplicate": return can.createEntries;
      case "rename": return can.rename;
      case "moveTo": return can.moveEntries;
    }
  }

  // What an answered name dialog runs. The dialog waits for the returned
  // promise, so it stays open until the change is made or has failed.
  async function submit(value: string) {
    const intent = inputIntent;
    if (intent === null) return;
    // ターミナルのパスの操作は、ダイアログを開いたままのペインを別の接続先へ移せる。
    if (source === null || !isSameSource(source, intent.source) || !sourceTakes(intent)) {
      setInputIntent(null);
      return;
    }
    if (intent.kind === "mkdir") await makeDirectory(source, value);
    else if (intent.kind === "createFile") await makeEmptyFile(value);
    else if (intent.kind === "rename") await rename(source, intent.entry, value);
    else if (intent.kind === "duplicate") await queueRemoteOperation([intent.entry], "copy", () => join(parentOf(intent.entry.path), value));
    else await moveEntriesTo(source, intent.entries, value);
  }

  // 削除ジョブを積めなかったときは、確認ダイアログを開いたまま、その中に失敗を出す。
  // 一部でも積めたらダイアログを閉じ、失敗は画面に出す。
  async function remove() {
    if (deleteIntent === null || acting || !deleteIntent.isCurrent()) return;
    if (deleteIntent.source.removeEntries !== undefined) {
      await removeImmediate(deleteIntent);
      return;
    }
    const deleting = deleteIntent.entries;
    const targetAlias = deleteIntent.source.alias;
    const existingJobIds = new Set(sftpTransferManager.getSnapshot().map((job) => job.id));
    const queued = () => {
      setDeleteIntent(null);
      setSelectedPaths(new Set());
      onQueueOpen();
    };
    setActing(true);
    setProblem("");
    setDeleteProblem("");
    try {
      await sftpTransferManager.addRemoteTransfers(deleting.map((entry) => ({
        sourceAlias: targetAlias, sourcePath: entry.path,
        targetAlias, targetPath: entry.path,
        kind: entry.type === "directory" ? "folder" : "file",
        name: entry.name, totalBytes: -1,
      })), "delete");
      queued();
    } catch (error) {
      if (sftpTransferManager.getSnapshot().some((job) => !existingJobIds.has(job.id) && job.operation === "delete")) {
        queued();
        report(error, "sftp.problem.deleteFailed");
      } else {
        setDeleteProblem(sftpProblemText(t, error, "sftp.problem.deleteFailed"));
      }
    } finally {
      setActing(false);
    }
  }

  async function removeImmediate(intent: NonNullable<typeof deleteIntent>) {
    setActing(true);
    setProblem("");
    setDeleteProblem("");
    try {
      await intent.source.removeEntries?.(intent.entries);
      if (!intent.isCurrent()) return;
      setDeleteIntent(null);
      setSelectedPaths(new Set());
      await refreshAfterChange();
    } catch (error) {
      if (intent.isCurrent()) setDeleteProblem(localMutationProblemText(t, error, "sftp.problem.deleteFailed"));
    } finally {
      setActing(false);
    }
  }

  function deleteSelection() {
    if (selectedEntries.length === 0 || acting || source === null || !source.can.delete) return;
    // Focus survives the reload by moving to whatever takes the topmost
    // removed row's place.
    const removed = new Set(selectedEntries.map((entry) => entry.path));
    const survivor = rowKeys.slice(rowKeys.findIndex((key) => removed.has(key)) + 1).find((key) => !removed.has(key));
    focusAfterReload(survivor ?? rowKeys.filter((key) => !removed.has(key)).pop() ?? parentRowKey);
    onInteract?.();
    setDeleteProblem("");
    setDeleteIntent({ entries: selectedEntries, source, path, isCurrent: generation.observe() });
  }

  function ask(change: SFTPInputChange) {
    if (source === null) return;
    onInteract?.();
    setInputProblem("");
    setInputIntent({ ...change, source });
  }

  function renameSelection() {
    if (selectedEntry === null || acting) return;
    ask({ kind: "rename", entry: selectedEntry });
  }

  async function copySelected(kind: "name" | "path") {
    onInteract?.();
    try {
      await clipboard.writeText(selectedEntries.map((entry) => kind === "name" ? entry.name : entry.path).join("\n"));
      showToast(t("copy.done"), { tone: "success" });
    } catch {
      setProblem(t("copy.refused"));
    }
  }

  async function copyCurrentPath() {
    try {
      await clipboard.writeText(path);
      setProblem("");
      showToast(t("copy.done"), { tone: "success" });
    } catch { setProblem(t("copy.refused")); }
  }

  return {
    acting,
    undo,
    dismissUndo: () => setUndo(null),
    offerUndo,
    inputIntent,
    inputProblem,
    deleting,
    // 確認を出したときの接続先。ペインが今つないでいる接続先は、確認のあいだに替わることがある。
    deletingFrom: deleteIntent?.source ?? null,
    deleteProblem,
    ask,
    cancelInput: () => setInputIntent(null),
    cancelDelete: () => { if (acting) return; cancelPendingFocus(); setDeleteIntent(null); },
    deleteSelection,
    renameSelection,
    copySelected,
    copyCurrentPath,
    submit,
    remove,
  };
}

export type SFTPEntryActionsModel = ReturnType<typeof useSFTPEntryActions>;

// 同じ接続名（またはこのマシン）なら、今それを表すオブジェクトが別のものでも同じ接続先とみなす。
function isSameSource(current: SFTPSource, asked: SFTPSource): boolean {
  return current.alias === asked.alias && current.local === asked.local;
}
