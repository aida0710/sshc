import { useEffect, useEffectEvent, type ReactNode } from "react";
import type { RemoteEnginesApi } from "../api/remoteEngines";
import { runTargetName } from "../api/runTargetNames";
import { useTranslate } from "../i18n/context";
import { CommandOutput } from "../ui/CommandOutput";
import { WorkingMark } from "../ui/WorkingMark";
import { Button, Notice } from "../ui/surface";
import { useElapsedSeconds } from "../ui/useElapsedSeconds";
import { RunTargetProblemNotice } from "./RunTargetProblemNotice";
import { useEngineInfo } from "./useEngineInfo";
import { RunTargetCompatibilityChange } from "./RunTargetCompatibilityChange";
import type { CompatibilitySides } from "./runTargetCompatibility";
import { VersionCard } from "./RunTargetVersionCard";
import { hintText } from "../ui/form";

// RunTargetEngineUpdate shows the two sshc versions that do not work together
// and updates the run target's sshc in the terminal area itself. Unlike the
// engine information dialog, it does not ask for a confirmation: what the
// update ends is said next to the button before it is pressed, and nothing on
// that engine can be used from here until it is updated anyway.
export function RunTargetEngineUpdate({
  runTarget,
  api,
  remoteVersion,
  localVersion,
  sides,
  vaultRevision,
  onUpdated,
  children,
}: {
  runTarget: string;
  api: RemoteEnginesApi;
  // remoteVersion is the version the engine was refused with.
  remoteVersion: string;
  localVersion: string;
  // sides は、このマシンと接続先の互換の番号。分からなければ null。
  sides: CompatibilitySides | null;
  vaultRevision: number;
  // onUpdated reads the session list again once the host's sshc has ended
  // and succeeded.
  onUpdated: () => void;
  // children are the panel's other actions, shown beside the update.
  children: ReactNode;
}) {
  const t = useTranslate();
  const name = runTargetName(runTarget);
  const info = useEngineInfo({ runTarget, api, translate: t, vaultRevision });
  const updating = info.running === "update";
  const elapsed = useElapsedSeconds(updating);
  const succeeded = info.lastResult?.succeeded === true;

  // 読み直しは、成功するたびに1回だけ頼む。読み直しても互換の番号が合わずに断られると、この画面は描き直されて
  // onUpdated が新しい関数になる。それを effect の依存に入れると、断られるたびにまた読み直し、止まらなくなる。
  const updated = useEffectEvent(onUpdated);
  useEffect(() => { if (succeeded) updated(); }, [succeeded]);

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
        <VersionCard label={name} version={remoteVersion} compatibility={sides?.remote} differs />
        <span aria-hidden="true" className="text-ink-faint">→</span>
        <VersionCard label={t("runTarget.thisMachineNote")} version={localVersion} compatibility={sides?.thisMachine} differs={false} />
      </div>
      {updating ? (
        <p role="status" className="flex items-center gap-2 text-xs text-ink-muted">
          <WorkingMark />
          {t("runTarget.updateProgress", { alias: name, seconds: String(elapsed) })}
        </p>
      ) : null}
      {info.actionProblem === null ? null : <RunTargetProblemNotice problem={{ ...info.actionProblem, alias: name }} showAlias={false} />}
      {info.lastResult === null ? null : (
        <Notice tone={succeeded ? "success" : "danger"}>{t(succeeded ? "engineInfo.updated" : "engineInfo.actionFailed")}</Notice>
      )}
      <CommandOutput output={info.output} label={t("engineInfo.output")} />
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" busy={updating} busyLabel={t("busy.updating")} disabled={info.running !== null} onClick={() => void info.run("update")}>
          {t("runTarget.update", { alias: name })}
        </Button>
        {children}
      </div>
      <div className={hintText}>
        <p>{t("runTarget.updateConsequence", { alias: name })}</p>
        <RunTargetCompatibilityChange target={null} side={{ kind: "remote", alias: name, sides }} />
      </div>
    </div>
  );
}
