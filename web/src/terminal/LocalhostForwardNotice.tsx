import { useEffect, type MouseEvent } from "react";
import { useTranslate } from "../i18n/context";
import { FloatNoticeLayer, type FloatNoticePlacement } from "../ui/FloatNoticeLayer";
import { IconButton } from "../ui/IconButton";
import { NoticeCountdownBar, noticeCountdownFrame } from "../ui/NoticeCountdownBar";
import { Icon } from "../ui/icons";
import { useClipboardCopy } from "../ui/useClipboardCopy";
import { useNoticeHold } from "../ui/useNoticeHold";
import { usePageVisible } from "../ui/usePageVisible";
import { WorkingMark } from "../ui/WorkingMark";
import type { LocalhostForwardNotice as Notice } from "./useLocalhostLinkForwarding";

// 開いた・転送できなかった知らせを出しておく長さ。開いたアドレスを読み、［リンクをコピー］か［転送を止める］へ
// 手を動かすのに足りる長さにした。転送は止めるまで動き続ける。SSH のセッションの転送は、知らせが消えたあとも
// ［…］の［ポート転送］から止められる。
export const localhostForwardNoticeMs = 10_000;

// 知らせの中の、字だけのボタン。閉じたセッションの［取り消す］と同じ形にする。
const noticeAction = "shrink-0 rounded-md px-2 py-1 font-semibold text-accent transition-colors hover:bg-hover disabled:text-ink-faint mobile-layout:min-h-9 mobile-layout:px-3";

// keepTerminalFocus は、知らせのボタンをマウスで押しても、フォーカスをターミナルに残す。知らせは押したあとに消えるので、
// ボタンがフォーカスを取ると、続けて打った文字がどこにも届かない。
function keepTerminalFocus(event: MouseEvent) {
  event.preventDefault();
}

// LocalhostForwardNotice は、localhost のリンクを転送して開いたこと（useLocalhostLinkForwarding）の知らせである。
// 転送を待つ・開いた・転送できなかった、の段ごとに、先頭の印と文を入れ替える。入れ替わりは短いフェードで見せ、
// 何が起きたかを目で追えるようにする（index.css の .sshc-notice-swap）。開いたあとと転送できなかったときは、
// しばらくして消える。新しいタブを開くとこのページは裏に回るので、裏にいるあいだは消す時計を止め、戻ってきた
// ときに読めるようにする。
export function LocalhostForwardNotice({ notice, onStop, onDismiss }: {
  notice: Notice | null;
  onStop: () => void;
  onDismiss: () => void;
}) {
  return (
    <FloatNoticeLayer notice={(placement) => (notice === null ? null : (
      <LocalhostForwardNoticeCard key={notice.id} notice={notice} placement={placement} onStop={onStop} onDismiss={onDismiss} />
    ))} />
  );
}

function LocalhostForwardNoticeCard({ notice, placement, onStop, onDismiss }: {
  notice: Notice;
  placement: FloatNoticePlacement;
  onStop: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslate();
  const { holding, handlers } = useNoticeHold();
  const pageVisible = usePageVisible();
  const settled = notice.phase !== "forwarding";
  // 載せているあいだと裏にいるあいだは時計を止め、動かし直すときに最初から数える。
  const counting = settled && !holding && pageVisible;
  useEffect(() => {
    if (!counting) return;
    const timer = window.setTimeout(onDismiss, localhostForwardNoticeMs);
    return () => window.clearTimeout(timer);
  }, [counting, onDismiss]);
  const about = { machine: notice.machine, destination: notice.destination };
  return (
    <div
      data-localhost-forward-notice={notice.phase}
      data-placement={placement}
      className={`sshc-float-notice pointer-events-auto flex w-full max-w-md items-start gap-2 rounded-md border border-line bg-toolbar/95 py-2 pl-3 pr-1 text-xs text-ink shadow-float backdrop-blur ${noticeCountdownFrame}`}
      {...handlers}
    >
      <div key={notice.phase} className="sshc-notice-swap flex min-w-0 grow items-start gap-2">
        <NoticeMark phase={notice.phase} />
        <div className="flex min-w-0 grow flex-col gap-1">
          {/* loading-line-exempt: 画面の上に浮かぶ知らせの文で、待つ印は先頭の NoticeMark が出す。 */}
          <p className="break-words font-medium">
            {notice.phase === "forwarding" ? t("terminal.localhostForwarding", about)
              : notice.phase === "failed" ? t("terminal.localhostForwardFailed", about)
                : t(notice.reused ? "terminal.localhostForwardReused" : "terminal.localhostForwarded", about)}
          </p>
          {notice.phase === "failed" ? <p className="break-words text-ink-muted">{notice.reason}</p> : null}
          {notice.phase === "opened" ? <OpenedForward notice={notice} onStop={onStop} /> : null}
        </div>
      </div>
      <IconButton label={t("floatNotice.dismiss")} size="compact" onMouseDown={keepTerminalFocus} onClick={onDismiss}>
        <Icon name="close" className="size-3" />
      </IconButton>
      {/* 止めているあいだは、数え直す前の長さ（端から端まで）で止めておく。 */}
      {settled ? <NoticeCountdownBar key={String(counting)} remainingMs={localhostForwardNoticeMs} paused={!counting} /> : null}
    </div>
  );
}

// NoticeMark は、知らせの段を表す先頭の印である。待つあいだは回る印、開いたら ✓、転送できなければ警告の印にする。
function NoticeMark({ phase }: { phase: Notice["phase"] }) {
  const mark = "mt-px size-3.5 shrink-0";
  if (phase === "forwarding") return <WorkingMark className={`${mark} text-ink-muted`} />;
  if (phase === "failed") return <Icon name="warning" className={`${mark} text-danger`} />;
  return <Icon name="check" className={`${mark} text-live`} />;
}

// OpenedForward は、開いたアドレスと、その転送への操作である。ブラウザがタブを開くのを止めたときも、アドレスを
// 押せば開ける。
function OpenedForward({ notice, onStop }: { notice: Extract<Notice, { phase: "opened" }>; onStop: () => void }) {
  const t = useTranslate();
  const { state, copy } = useClipboardCopy(notice.url);
  return (
    <>
      <a href={notice.url} target="_blank" rel="noopener noreferrer" className="break-all font-mono text-ink-muted hover:text-ink hover:underline">
        {notice.url}
      </a>
      <div className="-ml-2 flex flex-wrap items-center gap-1">
        <button type="button" className={noticeAction} onMouseDown={keepTerminalFocus} onClick={copy}>
          {state === "copied" ? t("copy.copied") : t("terminal.linkCopy")}
        </button>
        {/* 知らせの中の字だけのボタン（閉じたセッションの［取り消す］と同じ形）で、枠のある Button を使わない。待つあいだは
            Button と同じく、回る印と「停止中…」を出す。 */}
        {/* busy-label-exempt: 上の理由 */}
        <button type="button" className={`${noticeAction} inline-flex items-center gap-1.5`} aria-busy={notice.stopping || undefined} disabled={notice.stopping} onMouseDown={keepTerminalFocus} onClick={onStop}>
          {notice.stopping ? <><WorkingMark className="size-3" />{t("busy.stopping")}</> : t("terminal.localhostForwardStop")}
        </button>
        {/* ボタンの名前が替わっただけでは読み上げられないので、結果を別に知らせる。断られたことは見える字で残す。 */}
        <span aria-live="polite" className={state === "failed" ? "text-danger" : "sr-only"}>
          {state === "copied" ? t("copy.done") : state === "failed" ? t("copy.refused") : ""}
        </span>
      </div>
    </>
  );
}
