import { useId } from "react";
import { useTranslate } from "../i18n/context";
import { ActionArea } from "../ui/ActionArea";
import { ModalShell } from "../ui/ModalShell";
import { Button } from "../ui/surface";
import { ConfirmedItemList } from "./ConfirmedItemList";
import type { RemoteDrop } from "./useSFTPTransfers";
import { DialogHeading } from "../ui/DialogHeading";

// SFTPRemoteDropDialog は、別の接続先からドラッグした項目を、コピーするか移動するかを尋ねる。
export function SFTPRemoteDropDialog({ drop, onAccept, onDismiss }: {
  drop: RemoteDrop;
  onAccept: (operation: "copy" | "move") => void;
  onDismiss: () => void;
}) {
  const t = useTranslate();
  const id = useId();
  const { payload, target } = drop;
  const count = payload.entries.length;
  return (
    <ModalShell labelledBy={id} onDismiss={onDismiss} panelClassName="w-full max-w-md">
      <DialogHeading id={id} heading={t(count === 1 ? "sftp.remoteDropHeading" : "sftp.remoteDropHeadingCount", { alias: target.source.alias, count })} />
      <div className="space-y-2 text-sm text-ink-muted">
        <p className="[overflow-wrap:anywhere]">{t("sftp.remoteDropDestination", { target: `${target.source.alias}:${target.path}` })}</p>
        <ConfirmedItemList items={payload.entries.map((entry) => entry.path)} />
      </div>
      <ActionArea placement="inline">
        <Button onClick={onDismiss}>{t("sftp.cancel")}</Button>
        <Button onClick={() => onAccept("move")}>{t("sftp.moveHere")}</Button>
        <Button kind="primary" onClick={() => onAccept("copy")}>{t("sftp.copyHere")}</Button>
      </ActionArea>
    </ModalShell>
  );
}
