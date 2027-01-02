import { useId, useState } from "react";
import type { ApiError } from "../api/client";
import { runTargetName } from "../api/runTargetNames";
import type { RemoteEnginesApi } from "../api/remoteEngines";
import { useLanguage } from "../i18n/context";
import { DotSeparatedLine } from "../ui/DotSeparatedLine";
import { formatTimeOfDay } from "../ui/format";
import { Icon, type IconName } from "../ui/icons";
import { Button } from "../ui/surface";
import { RunTargetEngineUpdate } from "./RunTargetEngineUpdate";
import { RunTargetThisMachineUpdate } from "./RunTargetThisMachineUpdate";
import { compatibilitySidesOf, isThisMachineOlder } from "./runTargetCompatibility";
import { RemoteEngineStartCommands } from "./RemoteEngineStartCommands";
import { RunTargetRefusalDetails } from "./RunTargetRefusalDetails";
import { RunTargetVaultUnlock } from "./RunTargetVaultUnlock";
import { runTargetRefusalText } from "./runTargetProblem";
import { sessionListPollIntervalMs } from "./sessions";
import { RunTargetDisconnectionModal } from "./RunTargetDisconnectionModal";
import { sectionHeading } from "../ui/form";

// 後ろの画面より先に目に入るよう、モーダルの見出しと印は、パネルより大きくする。
const sizes = {
  panel: { row: "gap-3", heading: sectionHeading, reason: "text-sm", badge: "size-9 rounded-md", icon: "size-[18px]" },
  // 右の余白は、右上の［×］のぶんである。
  modal: { row: "gap-4 pr-8 mobile-layout:gap-3", heading: "text-xl font-semibold text-ink mobile-layout:text-lg", reason: "text-base mobile-layout:text-sm", badge: "size-12 rounded-inset mobile-layout:size-9", icon: "size-6 mobile-layout:size-[18px]" },
} as const;

// RunTargetRefusalPanel は、実行先のエンジンがセッションの一覧を断っているあいだ、理由と、それを直す操作（Vault の
// パスワード、更新、つなぎ直し）を、ターミナルの領域に出す。サイドバー、実行先の切り替え、ほかの画面はそのまま使える。
// 一覧は数秒ごとに読み続けるので、エンジンが答えると自動で消える。
//
// 画面を隠して出す。onDismiss を渡したときは、後ろのターミナルを残すモーダル（RunTargetDisconnectionModal）で出す。
export function RunTargetRefusalPanel({
  runTarget,
  refusal,
  refusedAt,
  api,
  localVersion,
  vaultRevision,
  onReconnect,
  onUseThisMachine,
  onUnlocked,
  onOpenVault,
  onOpenEngineInfo,
  onOpenThisMachineUpdate,
  onDismiss,
}: {
  runTarget: string;
  refusal: ApiError;
  // refusedAt is when the list was last refused.
  refusedAt: Date | null;
  api: RemoteEnginesApi;
  localVersion: string;
  vaultRevision: number;
  // onReconnect reads the session list again.
  onReconnect: () => Promise<void>;
  onUseThisMachine: () => void;
  onUnlocked: () => void;
  // onOpenVault は、その sshc エンジンの Vault の画面を開く。Vault が無いときは、そこで作る。
  onOpenVault: () => void;
  onOpenEngineInfo: () => void;
  // onOpenThisMachineUpdate は、このマシンに戻して、このマシンの sshc の更新の画面を開く。古いのがこのマシンの
  // ときに出す。
  onOpenThisMachineUpdate: () => void;
  onDismiss?: () => void;
}) {
  const { t, locale } = useLanguage();
  const headingId = useId();
  const detailsId = useId();
  const [reconnecting, setReconnecting] = useState(false);
  const [detailsShown, setDetailsShown] = useState(false);
  const { heading, reason } = runTargetRefusalText(t, refusal, runTargetName(runTarget));
  const sides = compatibilitySidesOf(refusal);

  async function reconnect() {
    setReconnecting(true);
    try {
      await onReconnect();
    } finally {
      setReconnecting(false);
    }
  }

  const useThisMachine = <Button onClick={onUseThisMachine}>{t("runTarget.useThisMachine")}</Button>;
  let actions;
  switch (refusal.code) {
    case "remote_engine_vault_locked":
      actions = <RunTargetVaultUnlock runTarget={runTarget} api={api} onUnlocked={onUnlocked}>{useThisMachine}</RunTargetVaultUnlock>;
      break;
    // Vault が無いことはエンジンが確かめてある（remoteengine の vaultRefusal）ので、パスワードは尋ねない。
    case "remote_engine_vault_missing":
      actions = (
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" onClick={onOpenVault}>{t("runTarget.openVault")}</Button>
          {useThisMachine}
        </div>
      );
      break;
    case "remote_engine_incompatible":
      actions = sides !== null && isThisMachineOlder(sides) ? (
        <RunTargetThisMachineUpdate runTarget={runTarget} remoteVersion={refusal.problem?.detail ?? ""} localVersion={localVersion} sides={sides} onOpenThisMachineUpdate={onOpenThisMachineUpdate}>
          {useThisMachine}
        </RunTargetThisMachineUpdate>
      ) : (
        <RunTargetEngineUpdate runTarget={runTarget} api={api} remoteVersion={refusal.problem?.detail ?? ""} localVersion={localVersion} sides={sides} vaultRevision={vaultRevision} onUpdated={() => void onReconnect()}>
          {useThisMachine}
        </RunTargetEngineUpdate>
      );
      break;
    default:
      actions = (
        <div className="flex flex-wrap gap-2">
          <Button kind="primary" busy={reconnecting} busyLabel={t("busy.connecting")} onClick={() => void reconnect()}>{t("runTarget.reconnect")}</Button>
          {useThisMachine}
        </div>
      );
  }

  const size = sizes[onDismiss === undefined ? "panel" : "modal"];
  const content = (
    <>
      <div className={`flex items-start ${size.row}`}>
        <span className={`flex shrink-0 items-center justify-center bg-control text-ink-muted ${size.badge}`}>
          <Icon name={refusalIcon(refusal.code)} className={size.icon} />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={headingId} className={`${size.heading} break-words`}>{heading}</h2>
          {reason === "" ? null : <p className={`break-words leading-6 text-ink-muted ${size.reason}`}>{reason}</p>}
        </div>
      </div>
      {refusal.code === "remote_engine_not_running" ? <RemoteEngineStartCommands /> : null}
      {refusedAt === null ? null : (
        <DotSeparatedLine className="text-xs text-ink-muted">
          <span>{t("runTarget.lastTried")} <time dateTime={refusedAt.toISOString()} className="tabular-nums text-ink">{formatTimeOfDay(refusedAt, locale)}</time></span>
          <span>{t("runTarget.retrying", { seconds: String(sessionListPollIntervalMs / 1_000) })}</span>
        </DotSeparatedLine>
      )}
      {actions}
      {/* スマホではボタンの幅が文より広くなるので、文を左に寄せて、上の行と左端をそろえる。 */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <button type="button" aria-expanded={detailsShown} aria-controls={detailsId} onClick={() => setDetailsShown(!detailsShown)} className="text-left text-ink-muted underline underline-offset-2 hover:text-ink">
          {t("runTarget.details")}
        </button>
        <button type="button" onClick={onOpenEngineInfo} className="text-left text-ink-muted underline underline-offset-2 hover:text-ink">
          {t("engineInfo.open")}
        </button>
      </div>
      {detailsShown ? <RunTargetRefusalDetails id={detailsId} refusal={refusal} /> : null}
    </>
  );
  if (onDismiss !== undefined) return <RunTargetDisconnectionModal headingId={headingId} onDismiss={onDismiss}>{content}</RunTargetDisconnectionModal>;
  return (
    <div className="absolute inset-x-0 top-0 bottom-(--mobile-navigation-inset) z-30 flex items-center justify-center overflow-y-auto bg-canvas p-4">
      <section aria-labelledby={headingId} className="flex w-full max-w-lg flex-col gap-4 rounded-lg border border-line bg-card p-5 shadow-card">
        {content}
      </section>
    </div>
  );
}

// refusalIcon は、断りの元を絵で示す。Vault（ロックしているか、まだ無い）、更新するバージョン、エンジンに届かなかった
// 接続のどれかである。
function refusalIcon(code: string): IconName {
  if (code === "remote_engine_vault_locked" || code === "remote_engine_vault_missing") return "secrets";
  if (code === "remote_engine_incompatible") return "arrowUp";
  return "disconnect";
}
