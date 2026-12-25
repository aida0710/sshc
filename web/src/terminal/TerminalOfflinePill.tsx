import { useContext, type ReactNode } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { FloatNoticePlacementContext } from "../ui/floatNoticePlacement";
import { Icon } from "../ui/icons";
import { Presence } from "../ui/Presence";
import { WorkingMark } from "../ui/WorkingMark";
import { isEndedCover, type EndedCover, type OfflineCover } from "./offlineCover";
import { endedPillText, type EndedPillText } from "./offlinePillText";
import type { OfflineCoverState } from "./useOfflineCover";
import { useReconnectCountdown } from "./useReconnectCountdown";
import type { SessionRecovery } from "./useSessionRecovery";

// 知らせの中のボタン。知らせの丸みに合わせて丸くし、スマホでは指で押せる高さにする。
// tag-exempt: 名前の横のバッジではなく、押すボタンである。
const pillButton = "h-[26px] shrink-0 rounded-full border border-line bg-well px-2.5 text-xs text-ink transition-colors hover:bg-hover mobile-layout:h-8 mobile-layout:px-3";

// TerminalOfflinePill は、生きていないターミナルに重ねる知らせである。理由と、次に試すまでの時間と、操作を1行で言う。
// つながり直すと「接続しました」に変わり、少しして消える。終わったセッション（切断された、接続できなかった、終了した）
// には、［再接続］か［閉じる］を押すまで出し続ける。置く場所は、呼び手が FloatNoticeStack で決める。出入りの動きは
// index.css の .sshc-float-notice が描く。
//
// ほかの浮かべた知らせ（ui/FloatNotice）とは別の形にし、指で払っても消さない（ユーザーの判断、2026-12-26）。ターミナルが
// 今どうなっているかを言うもので、消すと、薄い画面に理由も操作も残らないためである。
export function TerminalOfflinePill({ state, session, recovery, onReviewHostKey, onLinkNow, onLinkStop, onCloseSession }: {
  state: OfflineCoverState;
  session: TerminalSession;
  recovery: SessionRecovery | undefined;
  // onReviewHostKey は、変わったホスト鍵を確かめる枠（HostKeyChangeCard）を開く。鍵が変わっていなければ undefined。
  onReviewHostKey: (() => void) | undefined;
  onLinkNow: () => void;
  onLinkStop: () => void;
  // onCloseSession は、このセッションを閉じる。終わったセッションの知らせが出す。
  onCloseSession: (() => void) | undefined;
}) {
  const t = useTranslate();
  const placement = useContext(FloatNoticePlacementContext);
  const { cover } = state;
  let tone: PillTone = "live";
  let content: ReactNode = state.restored ? <RestoredContent inputMayBeLost={state.inputMayBeLost} /> : null;
  if (isEndedCover(cover)) {
    const text = endedPillText(t, { cover, session, reconnectFailed: recovery?.reconnectFailed === true });
    tone = text.failed ? "danger" : "quiet";
    content = <EndedContent text={text} reconnect={reconnectOf(cover, session, recovery)} reconnectBusy={recovery?.reconnectBusy === true} onReviewHostKey={onReviewHostKey} onCloseSession={onCloseSession} />;
  } else if (cover !== null) {
    tone = "notice";
    content = <CoverContent cover={cover} session={session} recovery={recovery} onLinkNow={onLinkNow} onLinkStop={onLinkStop} />;
  }
  return (
    <Presence>
      {content === null ? null : (
        <div
          role="status"
          data-offline-pill={state.cover?.kind ?? "restored"}
          data-placement={placement}
          className={`sshc-float-notice pointer-events-auto flex min-h-[42px] max-w-full items-center gap-2.5 mobile-layout:gap-2 rounded-full border bg-card/80 py-1.5 pl-3.5 text-ui text-ink shadow-float backdrop-blur-[14px] ${pillBorders[tone]}`}
        >
          {content}
        </div>
      )}
    </Presence>
  );
}

function RestoredContent({ inputMayBeLost }: { inputMayBeLost: boolean }) {
  const t = useTranslate();
  return (
    <>
      <Icon name="check" className="size-3.5 shrink-0 text-live" />
      {/* 狭い画面で1行に入りきらないときは、補足を切らずに次の行へ送る。 */}
      <span className="flex min-w-0 flex-wrap gap-x-1.5">
        <span className="font-semibold">{t("terminal.offlineRestored")}</span>
        {inputMayBeLost ? <span className="text-ink-muted">{t("terminal.offlineInputMayBeLost")}</span> : null}
      </span>
    </>
  );
}

// CoverContent は、つながるのを待っているターミナルの知らせである。
function CoverContent({ cover, session, recovery, onLinkNow, onLinkStop }: {
  cover: Exclude<OfflineCover, EndedCover>;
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
    case "connecting":
      return <PillLine waiting heading={t("terminal.offlineReconnecting")} detail={t("terminal.offlineConnecting")} />;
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

// reconnectOf は、終わったセッションを［再接続］でつなぎ直す操作である。SSH のセッションは、同じ画面のままつなぎ直せる。
// sshcエンジンにもう無いセッションとローカルのシェルは、つなぎ直せないので閉じるだけにする。
function reconnectOf(cover: EndedCover, session: TerminalSession, recovery: SessionRecovery | undefined): (() => void) | undefined {
  if (cover.kind === "link-gone" || session.kind !== "ssh" || session.alias === undefined) return undefined;
  return recovery?.reconnect;
}

// EndedContent は、終わったセッションの知らせである。何が起きたかと、分かれば短い理由を言い、全文はツールチップに
// 出す。［再接続］か［閉じる］を押すまで出し続ける。
function EndedContent({ text, reconnect, reconnectBusy, onReviewHostKey, onCloseSession }: {
  text: EndedPillText;
  reconnect: (() => void) | undefined;
  reconnectBusy: boolean;
  onReviewHostKey: (() => void) | undefined;
  onCloseSession: (() => void) | undefined;
}) {
  const t = useTranslate();
  return (
    <PillLine waiting={false} tone={text.failed ? "danger" : "quiet"} heading={text.heading} detail={text.detail} detailSuffices={text.detailSuffices} title={text.full}>
      {onReviewHostKey === undefined ? null : (
        <button type="button" className={pillButton} disabled={reconnectBusy} onClick={onReviewHostKey}>{t("hostKeyChange.review")}</button>
      )}
      {reconnect === undefined ? null : (
        // 押すとセッションは接続中になり、知らせは「再接続中」に替わる。それまでの短いあいだは押せなくするだけにする。
        // 鍵を確かめるまでは、つなぎ直しても同じ理由で断られる。スマホではボタンが3つ並ぶと何が起きたかの文が切れるので、
        // ［再接続］を外す。入力欄の送信でもつなぎ直せる。
        <button type="button" className={`${pillButton} ${onReviewHostKey === undefined ? "" : "mobile-layout:hidden"}`} disabled={reconnectBusy} onClick={reconnect}>{t("terminal.manualReconnect")}</button>
      )}
      {onCloseSession === undefined ? null : (
        <button type="button" className={pillButton} onClick={onCloseSession}>{t("terminal.noticeCloseSession")}</button>
      )}
    </PillLine>
  );
}

// PillTone は、知らせの枠の色の役である。つながり直した（緑）、待っている（注意の色）、失敗で終わった（赤）、
// ふつうに終わった（線の色）。
type PillTone = "live" | "notice" | "danger" | "quiet";

const pillBorders: Record<PillTone, string> = {
  live: "border-live/50 pr-3.5",
  notice: "border-notice-line pr-2",
  danger: "border-danger/50 pr-2",
  quiet: "border-line pr-2",
};

// 止まっている知らせの印の色。待っているもの（再試行を止めた）は注意の色、終わったものはセッションの行の点と同じく、
// 失敗は赤、ふつうに終わったものは薄い色にする（sessionMarkerClass）。
const stillMarkTones = { notice: "bg-notice-ink", danger: "bg-danger", quiet: "bg-ink-faint" } as const;

// foldsOnPhone は、狭いスマホで、終わった知らせの文を2行に折り返す。見出しと補足の両方を出すときは、その間で折り返す。
// 指で押せる高さのボタンの隣なので、2行でも知らせの高さは変わらない。待っている知らせは、毎秒変わる秒読みで行の数が
// 変わらないように折り返さない。
const foldsOnPhone = "mobile-layout:flex mobile-layout:flex-wrap mobile-layout:gap-x-1.5 mobile-layout:whitespace-normal mobile-layout:text-balance mobile-layout:leading-snug";

// PillLine は、知らせの1行である。印、理由、淡い字の補足、ボタンを左から並べる。announcement は、補足の代わりに
// 読み上げる文（毎秒変わる秒読みを読み上げないため）。title は、切り詰めた文の全文（ツールチップ）。detailSuffices なら、
// ボタンの隣に両方の入る幅の無いスマホでは、補足だけを見出しの字で出す。それでも入らなければ折り返す（foldsOnPhone）。
// ツールチップはタッチでは出せず、切れた理由を読む方法が無いためである。
function PillLine({ waiting, tone = "notice", heading, detail, detailSuffices = false, announcement, title, children }: {
  waiting: boolean;
  tone?: keyof typeof stillMarkTones;
  heading: string;
  detail?: string | undefined;
  detailSuffices?: boolean;
  announcement?: string;
  title?: string | undefined;
  children?: ReactNode;
}) {
  const detailAlone = detail !== undefined && detailSuffices;
  return (
    <>
      {waiting
        ? <WorkingMark className="size-3 text-notice-ink" />
        : <span aria-hidden="true" className={`size-3 shrink-0 rounded-full ${stillMarkTones[tone]}`} />}
      <span title={title} className={`min-w-0 truncate ${waiting ? "" : foldsOnPhone}`}>
        <span className={`font-semibold ${detailAlone ? "mobile-layout:hidden" : ""}`}>{heading}</span>
        {detail === undefined ? null : (
          <span aria-hidden={announcement === undefined ? undefined : true}
            className={`ml-1.5 tabular-nums text-ink-muted ${waiting ? "" : "mobile-layout:ml-0"} ${detailAlone ? "mobile-layout:font-semibold mobile-layout:text-ink" : ""}`}>{detail}</span>
        )}
        {announcement === undefined ? null : <span className="sr-only">{announcement}</span>}
      </span>
      {children}
    </>
  );
}
