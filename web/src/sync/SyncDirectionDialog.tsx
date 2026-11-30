import { useState } from "react";
import type { SyncApi, SyncDirection } from "../api/sync";
import type { Translate } from "../i18n/context";
import { ActionArea } from "../ui/ActionArea";
import { hintText, sectionHeading } from "../ui/form";
import { ModalShell } from "../ui/ModalShell";
import { PanelState } from "../ui/PanelState";
import { Button, Notice } from "../ui/surface";
import { SyncChangedPaths } from "./SyncChangedPaths";
import { SyncDirectionField } from "./SyncDirectionField";
import { SyncErrorNotice } from "./SyncErrorNotice";
import { directionChange } from "./syncDirectionChange";
import { useNextPushDraft, type NextPushDraft } from "./useNextPushDraft";

// SyncDirectionDialog は、このマシンの同期の方向だけを変える。同期先、認証情報、鍵は保存してあるものを
// 使い続け、最後に同期した世代の記録も保つ。受信のみから送る側へ変えると、次の同期はこのマシンで変えた
// ファイル（このマシンにだけある秘密鍵を含む）を送るので、変える前にその一覧を見せる。変えるのに失敗した
// ときは、このダイアログの中に出す。背面の画面に出すとダイアログに隠れる。
export function SyncDirectionDialog({ api, current, busy, error, errorCode, t, onClose, onSubmit }: {
  api: Pick<SyncApi, "syncPushDraft">;
  current: SyncDirection;
  busy: boolean;
  error: string;
  errorCode: string;
  t: Translate;
  onClose: () => void;
  onSubmit: (direction: SyncDirection) => void;
}) {
  const [chosen, setChosen] = useState(current);
  const nextPush = useNextPushDraft(api);
  const change = directionChange(current, chosen);
  // 送り始めるのに、何を送るかを見せられないうちは変えさせない。
  const waitsForTheList = change === "startsSending" && nextPush.phase !== "ready";
  return (
    <ModalShell
      labelledBy="sync-direction-heading"
      onDismiss={() => {
        if (!busy) onClose();
      }}
      placement="sheet"
      panelClassName="flex max-h-[90vh] w-full max-w-lg flex-col overflow-auto"
    >
      <header className="flex items-center justify-between gap-3 border-b border-line bg-toolbar px-4 py-3">
        <h3 id="sync-direction-heading" className={sectionHeading}>
          {t("sync.directionDialog.heading")}
        </h3>
        <Button onClick={onClose} disabled={busy}>
          {t("sync.dialogClose")}
        </Button>
      </header>
      <div className="flex flex-col gap-4 p-4">
        <SyncErrorNotice message={error} code={errorCode} />
        <SyncDirectionField direction={chosen} onChange={setChosen} />
        <ChangesAtStake change={change} nextPush={nextPush} t={t} />
        <ActionArea placement="inline">
          <Button
            kind="primary"
            busy={busy}
            busyLabel={t("busy.changing")}
            disabled={change === "unchanged" || waitsForTheList}
            onClick={() => onSubmit(chosen)}
          >
            {t("sync.changeDirection")}
          </Button>
        </ActionArea>
      </div>
    </ModalShell>
  );
}

// ChangesAtStake は、方向を変えると扱いが変わる、このマシンの変更を並べる。
function ChangesAtStake({ change, nextPush, t }: {
  change: ReturnType<typeof directionChange>;
  nextPush: NextPushDraft;
  t: Translate;
}) {
  if (change !== "startsSending" && change !== "stopsSending") return null;
  if (nextPush.phase === "loading") {
    return <PanelState layout="line" tone="loading" title={t("sync.directionDialog.loading")} />;
  }
  if (nextPush.phase === "failed") {
    // 送るのをやめるときは、一覧が無くても変えてよい。送り始めるときは、変えるボタンを押せない理由になる。
    return change === "startsSending" ? <Notice tone="danger">{t("sync.directionDialog.listFailed")}</Notice> : null;
  }
  const { draft } = nextPush;
  if (draft.added + draft.modified + draft.removed === 0) {
    return change === "startsSending" ? <p className={hintText}>{t("sync.directionDialog.nothingToSend")}</p> : null;
  }
  return (
    <div className="flex flex-col gap-2">
      <Notice tone="notice">
        {t(change === "startsSending" ? "sync.directionDialog.willSend" : "sync.directionDialog.willKeep")}
      </Notice>
      <SyncChangedPaths paths={draft.paths} className="grid gap-2 text-xs sm:grid-cols-3" t={t} />
    </div>
  );
}
