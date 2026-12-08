import type { ReactNode } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { Presence } from "../ui/Presence";
import { WorkingMark } from "../ui/WorkingMark";
import type { OfflineCover } from "./offlineCover";
import type { OfflineCoverState } from "./useOfflineCover";
import { useReconnectCountdown } from "./useReconnectCountdown";
import type { SessionRecovery } from "./useSessionRecovery";

// 知らせの中のボタン。知らせの丸みに合わせて丸くし、スマホでは指で押せる高さにする。
// tag-exempt: 名前の横のバッジではなく、押すボタンである。
const pillButton = "h-[26px] shrink-0 rounded-full border border-line bg-well px-2.5 text-xs text-ink transition-colors hover:bg-hover mobile-layout:h-8 mobile-layout:px-3";

// TerminalOfflinePill は、切れているターミナルに重ねる知らせである。理由と、次に試すまでの時間と、操作を1行で言う。
// つながり直すと「接続しました」に変わり、少しして消える。placement は、ターミナルの上では下の端、チャットの上では
// 上の端（チャットの入力欄と重ねない）。出入りの動きは index.css の .sshc-float-notice が描く。
export function TerminalOfflinePill({ state, session, placement, recovery, onLinkNow, onLinkStop }: {
  state: OfflineCoverState;
  session: TerminalSession;
  placement: "top" | "bottom";
  recovery: SessionRecovery | undefined;
  onLinkNow: () => void;
  onLinkStop: () => void;
}) {
  const content = state.cover !== null
    ? <CoverContent cover={state.cover} session={session} recovery={recovery} onLinkNow={onLinkNow} onLinkStop={onLinkStop} />
    : state.restored ? <RestoredContent /> : null;
  return (
    <div className={`pointer-events-none absolute inset-x-2 z-40 flex justify-center ${placement === "top" ? "top-3" : "bottom-3"}`}>
      <Presence>
        {content === null ? null : (
          <div
            role="status"
            data-offline-pill={state.cover?.kind ?? "restored"}
            data-placement={placement}
            className={`sshc-float-notice pointer-events-auto flex min-h-[42px] max-w-full items-center gap-2.5 rounded-full border bg-card/80 py-1.5 pl-3.5 text-ui text-ink shadow-float backdrop-blur-[14px] ${state.cover === null ? "border-live/50 pr-3.5" : "border-notice-line pr-2"}`}
          >
            {content}
          </div>
        )}
      </Presence>
    </div>
  );
}

function RestoredContent() {
  const t = useTranslate();
  return (
    <>
      <Icon name="check" className="size-3.5 shrink-0 text-live" />
      <span className="font-semibold">{t("terminal.offlineRestored")}</span>
    </>
  );
}

function CoverContent({ cover, session, recovery, onLinkNow, onLinkStop }: {
  cover: OfflineCover;
  session: TerminalSession;
  recovery: SessionRecovery | undefined;
  onLinkNow: () => void;
  onLinkStop: () => void;
}) {
  const t = useTranslate();
  switch (cover.kind) {
    case "link-waiting":
      return (
        <PillLine
          waiting
          heading={t("terminal.offlineLinkLost")}
          // 秒読みは毎秒変わるので読み上げず、回数が変わったときだけ読み上げる。
          detail={t("terminal.offlineLinkWaiting", { attempt: String(cover.attempt), seconds: String(cover.seconds) })}
          announcement={t("terminal.linkWaitingAnnouncement", { attempt: String(cover.attempt) })}
        >
          <button type="button" className={pillButton} onClick={onLinkNow}>{t("terminal.offlineNow")}</button>
          <button type="button" className={pillButton} onClick={onLinkStop}>{t("terminal.offlineStop")}</button>
        </PillLine>
      );
    case "link-connecting":
      return (
        <PillLine waiting heading={t("terminal.offlineLinkLost")} detail={t("terminal.offlineLinkConnecting", { attempt: String(cover.attempt) })}>
          <button type="button" className={pillButton} onClick={onLinkStop}>{t("terminal.offlineStop")}</button>
        </PillLine>
      );
    case "link-stopped":
      return (
        <PillLine waiting={false} heading={t("terminal.offlineLinkStopped")}>
          <button type="button" className={pillButton} onClick={onLinkNow}>{t("terminal.offlineConnect")}</button>
        </PillLine>
      );
    case "reconnecting":
      return <ReconnectingContent session={session} recovery={recovery} />;
  }
}

function ReconnectingContent({ session, recovery }: { session: TerminalSession; recovery: SessionRecovery | undefined }) {
  const t = useTranslate();
  const { attempt, limit, seconds } = useReconnectCountdown(session.reconnect);
  const stop = recovery?.stopReconnecting === undefined ? null : (
    <button type="button" className={pillButton} disabled={recovery.stopBusy} onClick={recovery.stopReconnecting}>{t("terminal.offlineStop")}</button>
  );
  if (session.reconnect?.waitingForNetwork === true) {
    return <PillLine waiting heading={t("terminal.waitingForNetwork")}>{stop}</PillLine>;
  }
  return (
    <PillLine
      waiting
      heading={t("terminal.offlineReconnecting")}
      detail={seconds === null
        ? t("terminal.offlineReconnectingNow", { attempt, limit })
        : t("terminal.offlineReconnectingIn", { attempt, limit, seconds: String(seconds) })}
      announcement={t("terminal.reconnectingAttempt", { attempt, limit })}
    >
      {stop}
    </PillLine>
  );
}

// PillLine は、知らせの1行である。印、理由、淡い字の補足、ボタンを左から並べる。announcement は、補足の代わりに
// 読み上げる文（毎秒変わる秒読みを読み上げないため）。
function PillLine({ waiting, heading, detail, announcement, children }: {
  waiting: boolean;
  heading: string;
  detail?: string;
  announcement?: string;
  children?: ReactNode;
}) {
  return (
    <>
      {waiting
        ? <WorkingMark className="size-[11px] text-notice-ink" />
        : <span aria-hidden="true" className="size-[11px] shrink-0 rounded-full bg-notice-ink" />}
      <span className="min-w-0 truncate">
        <span className="font-semibold">{heading}</span>
        {detail === undefined ? null : (
          <span aria-hidden={announcement === undefined ? undefined : true} className="ml-1.5 tabular-nums text-ink-muted">{detail}</span>
        )}
        {announcement === undefined ? null : <span className="sr-only">{announcement}</span>}
      </span>
      {children}
    </>
  );
}
