import type { ReactNode } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate, type Translate } from "../i18n/context";
import { FloatNotice, type FloatNoticeTone } from "../ui/FloatNotice";
import { FloatNoticeAction } from "../ui/FloatNoticeAction";
import { Presence } from "../ui/Presence";
import { isEndedCover, offlineScene, type EndedCover, type OfflineCover } from "./offlineCover";
import { endedNoticeText } from "./offlineNoticeText";
import type { OfflineCoverState } from "./useOfflineCover";
import { useReconnectCountdown, type ReconnectCountdown } from "./useReconnectCountdown";
import type { SessionRecovery } from "./useSessionRecovery";

// 「接続しました」を出しておく時間。済んだことは出し続けない。読める長さだけ出して消す。
const restoredVisibleMs = 1_400;
// 届いていないかもしれない入力のことも伝えるときの時間。文が長く、打ち直すかどうかも考えるので、長めに出す。
const lostInputVisibleMs = 5_000;

type OfflineActions = {
  session: TerminalSession;
  recovery: SessionRecovery | undefined;
  // onReviewHostKey は、変わったホスト鍵を確かめる枠（HostKeyChangeCard）を開く。鍵が変わっていなければ undefined。
  onReviewHostKey: (() => void) | undefined;
  onLinkNow: () => void;
  onLinkStop: () => void;
  // onCloseSession は、このセッションを閉じる。終わったセッションの知らせが出す。
  onCloseSession: (() => void) | undefined;
};

// TerminalOfflineNotice は、生きていないターミナルに重ねる知らせである。理由と、次に試すまでの時間と、操作を1行で言う。
// つながり直すと「接続しました」に変わり、少しして消える。終わったセッション（切断された、接続できなかった、終了した）
// には、［再接続］か［閉じる］を押すまで出し続ける。置く場所は、呼び手が FloatNoticeStack で決める。
export function TerminalOfflineNotice({ state, shown, onDismiss, ...actions }: OfflineActions & {
  state: OfflineCoverState;
  shown: boolean;
  // onDismiss は、「接続しました」の時間が来たときと、指で払ったときに呼ぶ。
  onDismiss: () => void;
}) {
  return <Presence>{shown ? <OfflineNotice state={state} onDismiss={onDismiss} {...actions} /> : null}</Presence>;
}

function OfflineNotice({ state, onDismiss, ...actions }: OfflineActions & { state: OfflineCoverState; onDismiss: () => void }) {
  const t = useTranslate();
  const countdown = useReconnectCountdown(actions.session.reconnect);
  const { cover } = state;
  const said = cover === null ? restoredSaid(t, state.inputMayBeLost)
    : isEndedCover(cover) ? endedSaid(t, cover, actions)
      : waitingSaid(t, cover, { ...actions, countdown });
  return (
    <FloatNotice
      role="status"
      tone={said.tone}
      waiting={said.waiting ?? false}
      marker={{ "data-offline-notice": cover?.kind ?? "restored" }}
      visibleMs={cover !== null ? null : state.inputMayBeLost ? lostInputVisibleMs : restoredVisibleMs}
      turn={cover === null ? "restored" : offlineScene(cover)}
      onDismiss={onDismiss}
      actions={said.actions}
    >
      <OfflineText said={said} />
    </FloatNotice>
  );
}

// OfflineSaid は、知らせが言うことと、添える操作である。
type OfflineSaid = {
  tone: FloatNoticeTone;
  waiting?: boolean;
  heading: string;
  detail?: string | undefined;
  // announcement は、補足の代わりに読み上げる文。毎秒変わる秒読みを読み上げないため。
  announcement?: string;
  // title は、切り詰めた文の全文（ツールチップ）。
  title?: string | undefined;
  // detailSuffices なら、ボタンの隣に両方の入る幅の無いスマホでは、補足だけを見出しの字で出す。
  detailSuffices?: boolean;
  actions?: ReactNode;
};

function restoredSaid(t: Translate, inputMayBeLost: boolean): OfflineSaid {
  return {
    tone: "success",
    heading: t("terminal.offlineRestored"),
    detail: inputMayBeLost ? t("terminal.offlineInputMayBeLost") : undefined,
  };
}

// waitingSaid は、つながるのを待っているターミナルの知らせである。
function waitingSaid(t: Translate, cover: Exclude<OfflineCover, EndedCover>, { recovery, countdown, session, onLinkNow, onLinkStop }: OfflineActions & {
  countdown: ReconnectCountdown;
}): OfflineSaid {
  const waiting = { tone: "notice", waiting: true } as const;
  switch (cover.kind) {
    case "link-waiting":
      return {
        ...waiting,
        heading: t("terminal.offlineLinkLost"),
        // 秒読みは読み上げず、回数が変わったときだけ読み上げる。
        detail: t("terminal.offlineLinkWaiting", { attempt: String(cover.attempt), seconds: String(cover.seconds) }),
        announcement: t("terminal.linkWaitingAnnouncement", { attempt: String(cover.attempt) }),
        actions: (
          <>
            <FloatNoticeAction onClick={onLinkNow}>{t("terminal.offlineNow")}</FloatNoticeAction>
            <FloatNoticeAction onClick={onLinkStop}>{t("terminal.offlineStop")}</FloatNoticeAction>
          </>
        ),
      };
    case "link-connecting":
      return {
        ...waiting,
        heading: t("terminal.offlineLinkLost"),
        detail: t("terminal.offlineLinkConnecting", { attempt: String(cover.attempt) }),
        actions: <FloatNoticeAction onClick={onLinkStop}>{t("terminal.offlineStop")}</FloatNoticeAction>,
      };
    case "link-stopped":
      return {
        tone: "notice",
        heading: t("terminal.offlineLinkStopped"),
        actions: <FloatNoticeAction onClick={onLinkNow}>{t("terminal.offlineConnect")}</FloatNoticeAction>,
      };
    case "reconnecting":
      return {
        ...waiting,
        ...reconnectingText(t, session, countdown),
        actions: recovery?.stopReconnecting === undefined ? undefined : (
          <FloatNoticeAction disabled={recovery.stopBusy} onClick={recovery.stopReconnecting}>{t("terminal.offlineStop")}</FloatNoticeAction>
        ),
      };
    case "connecting":
      return { ...waiting, heading: t("terminal.offlineReconnecting"), detail: t("terminal.offlineConnecting") };
  }
}

function reconnectingText(t: Translate, session: TerminalSession, { attempt, limit, seconds }: ReconnectCountdown): Pick<OfflineSaid, "heading" | "detail" | "announcement"> {
  if (session.reconnect?.waitingForNetwork === true) return { heading: t("terminal.waitingForNetwork") };
  return {
    heading: t("terminal.offlineReconnecting"),
    detail: seconds === null
      ? t("terminal.offlineReconnectingNow", { attempt, limit })
      : t("terminal.offlineReconnectingIn", { attempt, limit, seconds: String(seconds) }),
    announcement: t("terminal.reconnectingAttempt", { attempt, limit }),
  };
}

// reconnectOf は、終わったセッションを［再接続］でつなぎ直す操作である。SSH のセッションは、同じ画面のままつなぎ直せる。
// sshcエンジンにもう無いセッションとローカルのシェルは、つなぎ直せないので閉じるだけにする。
function reconnectOf(cover: EndedCover, { session, recovery }: OfflineActions): (() => void) | undefined {
  if (cover.kind === "link-gone" || session.kind !== "ssh" || session.alias === undefined) return undefined;
  return recovery?.reconnect;
}

// endedSaid は、終わったセッションの知らせである。何が起きたかと、分かれば短い理由を言い、全文はツールチップに出す。
function endedSaid(t: Translate, cover: EndedCover, actions: OfflineActions): OfflineSaid {
  const { session, recovery, onReviewHostKey, onCloseSession } = actions;
  const { heading, detail, detailSuffices, full, failed } = endedNoticeText(t, { cover, session, reconnectFailed: recovery?.reconnectFailed === true });
  const reconnect = reconnectOf(cover, actions);
  const reconnectBusy = recovery?.reconnectBusy === true;
  return {
    tone: failed ? "danger" : "neutral",
    heading,
    detail,
    detailSuffices,
    title: full,
    actions: (
      <>
        {onReviewHostKey === undefined ? null : (
          <FloatNoticeAction disabled={reconnectBusy} onClick={onReviewHostKey}>{t("hostKeyChange.review")}</FloatNoticeAction>
        )}
        {reconnect === undefined ? null : (
          // 押すとセッションは接続中になり、知らせは「再接続中」に替わる。それまでの短いあいだは押せなくするだけにする。
          // 鍵を確かめるまでは、つなぎ直しても同じ理由で断られる。スマホではボタンが3つ並ぶと何が起きたかの文が切れるので、
          // ［再接続］を外す。入力欄の送信でもつなぎ直せる。
          <FloatNoticeAction hiddenOnPhone={onReviewHostKey !== undefined} disabled={reconnectBusy} onClick={reconnect}>{t("terminal.manualReconnect")}</FloatNoticeAction>
        )}
        {onCloseSession === undefined ? null : (
          <FloatNoticeAction onClick={onCloseSession}>{t("terminal.noticeCloseSession")}</FloatNoticeAction>
        )}
      </>
    ),
  };
}

// OfflineText は、知らせの文である。理由の見出しと、淡い字の補足を並べ、1行に入らなければ、その間で折り返す。スマホでは
// 切れた文をツールチップで読めないので、「…」で切らない。
function OfflineText({ said: { heading, detail, announcement, title, detailSuffices = false } }: { said: OfflineSaid }) {
  const detailAlone = detail !== undefined && detailSuffices;
  return (
    <span title={title} className="flex flex-wrap gap-x-1.5 text-balance leading-snug">
      <span className={`font-semibold ${detailAlone ? "mobile-layout:hidden" : ""}`}>{heading}</span>
      {detail === undefined ? null : (
        <span aria-hidden={announcement === undefined ? undefined : true}
          className={`tabular-nums text-ink-muted ${detailAlone ? "mobile-layout:font-semibold mobile-layout:text-ink" : ""}`}>{detail}</span>
      )}
      {announcement === undefined ? null : <span className="sr-only">{announcement}</span>}
    </span>
  );
}
