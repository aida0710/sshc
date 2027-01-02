import type { ReactNode } from "react";
import { runTargetName } from "../api/runTargetNames";
import { useTranslate } from "../i18n/context";
import { hintText } from "../ui/form";
import { Button } from "../ui/surface";
import type { CompatibilitySides } from "./runTargetCompatibility";
import { VersionCard } from "./RunTargetVersionCard";

// RunTargetThisMachineUpdate は、古いのがこのマシンの sshc で、接続先と組み合わせて使えないときの案内。接続先を
// 更新しても使えるようにならないので、接続先の更新は出さず、このマシンの更新の画面へ案内する。
export function RunTargetThisMachineUpdate({ runTarget, remoteVersion, localVersion, sides, onOpenThisMachineUpdate, children }: {
  runTarget: string;
  remoteVersion: string;
  localVersion: string;
  sides: CompatibilitySides;
  // onOpenThisMachineUpdate は、このマシンに戻して、このマシンの sshc の更新の画面を開く。
  onOpenThisMachineUpdate: () => void;
  // children は、パネルのほかの操作。
  children: ReactNode;
}) {
  const t = useTranslate();
  const name = runTargetName(runTarget);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <VersionCard label={t("runTarget.thisMachineNote")} version={localVersion} compatibility={sides.thisMachine} differs />
        <span aria-hidden="true" className="text-ink-faint">→</span>
        <VersionCard label={name} version={remoteVersion} compatibility={sides.remote} differs={false} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" onClick={onOpenThisMachineUpdate}>{t("runTarget.updateThisMachine")}</Button>
        {children}
      </div>
      <p className={hintText}>{t("runTarget.updateThisMachineHint", { alias: name })}</p>
    </div>
  );
}
