import type { PendingFileState } from "../api/config";
import type { MessageKey } from "../i18n/messages";
import type { TagTone } from "../ui/Tag";

type FileStateLabel = { label: MessageKey; tone: TagTone };

// stateLabels は、中断した変更のファイルの現在の状態の名前。中断のあとに変わったものと読めないものを、目に付く色にする。
const stateLabels: Record<string, FileStateLabel> = {
  before: { label: "history.discard.stateBefore", tone: "neutral" },
  after: { label: "history.discard.stateAfter", tone: "neutral" },
  reverted: { label: "history.discard.stateReverted", tone: "warn" },
  changed: { label: "history.discard.stateChanged", tone: "warn" },
  unreadable: { label: "history.discard.stateUnreadable", tone: "warn" },
  unopenable: { label: "history.discard.stateUnopenable", tone: "warn" },
};

// unknownState は、この画面より新しい sshc エンジンが足した状態の名前。
const unknownState: FileStateLabel = { label: "history.discard.stateUnknown", tone: "warn" };

// fileStateLabel は、ファイルの現在の状態の名前を返す。済んだ削除と移動は、何が起きたかを言う。削除したファイルの中身は
// バックアップにしか無く、破棄するとどこにも残らないので、目に付く色にする。
export function fileStateLabel({ action, state }: PendingFileState): FileStateLabel {
  if (state === "after" && action === "remove") return { label: "history.discard.stateDeleted", tone: "warn" };
  if (state === "after" && action === "rmdir") return { label: "history.discard.stateDeleted", tone: "neutral" };
  if (state === "after" && action === "move") return { label: "history.discard.stateMoved", tone: "neutral" };
  return stateLabels[state] ?? unknownState;
}
