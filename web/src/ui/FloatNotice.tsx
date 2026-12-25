import { useContext, useRef, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { FloatNoticePlacementContext } from "./floatNoticePlacement";
import { IconButton } from "./IconButton";
import { Icon } from "./icons";
import { NoticeCountdownBar } from "./NoticeCountdownBar";
import { keepKeyboardAsIs } from "./softKeyboard";
import { SwipeAwayContext } from "./swipeAwayContext";
import { useNoticeExpiry } from "./useNoticeExpiry";
import { useNoticeHold } from "./useNoticeHold";
import { useSwipeAway } from "./useSwipeAway";
import { WorkingMark } from "./WorkingMark";

// FloatNoticeTone は、知らせの枠と先頭の印の色の役である。ふつう（印なし）、済んだ、待っている・手を動かしてほしい、失敗。
export type FloatNoticeTone = "neutral" | "success" | "notice" | "danger";

const toneBorders: Record<FloatNoticeTone, string> = {
  neutral: "border-line",
  success: "border-line",
  notice: "border-notice-line",
  danger: "border-danger/50",
};

// FloatNotice は、画面に浮かべる知らせ1つである。短い知らせ、［取り消す］の付いた知らせ、切れたターミナルの知らせ、
// 転送の知らせのどれも、この部品で描く。枠、先頭の印、消えるまでの時間と残り時間の帯、×、指で払って消す動きを持つ。
//
// 形は1つだけで、知らせの種類では変えない。ボタンは文の右に置き、文に textRoom の幅が残らないときだけ文の下へ送る。
//
// 置く場所は、積む場所（ToastProvider、FloatNoticeStack）が決める。className を受け取らないのは、呼び手が位置を書くと、
// 帯のための relative と取り合って、画面の端にずれるためである。出入りの動きは、呼び手が Presence で付ける。
export function FloatNotice({ tone = "neutral", waiting = false, role, marker, visibleMs, countsWhileHeld = false, turn = "", onDismiss, closeButton = false, actions, children }: {
  tone?: FloatNoticeTone;
  // waiting は、済むのを待っているか。先頭の印を、回る印にする。
  waiting?: boolean;
  // role は、読み上げの領域の役。知らせを積む場所が読み上げの領域（ToastProvider）なら、渡さない。
  role?: "status" | "alert";
  // marker は、知らせの種類を表す data 属性である。テストが知らせを探すのに使う。
  marker?: Readonly<Record<`data-${string}`, string>>;
  // visibleMs は、出しておく長さ。null なら、自動では消さない。
  visibleMs: number | null;
  // countsWhileHeld は、載せているあいだも残り時間が減るか（useNoticeExpiry）。
  countsWhileHeld?: boolean;
  // turn は、同じ知らせの中身が次の段へ替わると替わる値である。中身をフェードで入れ替え、時間を最初から数える。
  turn?: number | string;
  // onDismiss は、時間が来たとき、×を押したとき、指で払ったときに呼ぶ。消すのは呼び手である。
  onDismiss: () => void;
  closeButton?: boolean;
  // actions は、知らせの操作（FloatNoticeAction）である。
  actions?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslate();
  const placement = useContext(FloatNoticePlacementContext);
  const swipes = useContext(SwipeAwayContext);
  const frame = useRef<HTMLDivElement>(null);
  const { held, handlers } = useNoticeHold(frame);
  const { counting } = useNoticeExpiry({ visibleMs, countsWhileHeld, held, turn, onExpire: onDismiss });
  useSwipeAway({ frame, enabled: swipes, placement, turn, onAway: onDismiss });
  // 押す物も払う動きも無い知らせは、下にある物を押せるように、ポインタの操作を受けない。
  const receivesPointer = swipes || closeButton || actions !== undefined;
  return (
    <div
      ref={frame}
      role={role}
      {...marker}
      data-placement={placement}
      // 払う指を、ナビゲーションの引き出し（useNavigationSwipe）が受け取らないようにする。
      {...(swipes ? { "data-owns-touch": "", onMouseDown: keepKeyboardAsIs } : {})}
      className={`${frameShape} ${toneBorders[tone]} ${receivesPointer ? "pointer-events-auto" : "pointer-events-none"} ${swipes ? "touch-none" : ""}`}
      {...handlers}
    >
      <div key={turn} className="sshc-notice-swap flex min-w-0 grow flex-wrap items-center gap-x-2">
        <div className={`flex min-w-0 items-center gap-2 py-1 ${textRoom}`}>
          <FloatNoticeMark tone={tone} waiting={waiting} />
          <div className={`flex min-w-0 grow flex-col gap-1 ${textWrap}`}>{children}</div>
        </div>
        {actions === undefined ? null : <div className="-mr-2 ml-auto flex shrink-0 items-center">{actions}</div>}
      </div>
      {closeButton ? (
        <div className="-mr-2 shrink-0">
          <IconButton label={t("floatNotice.dismiss")} size="compact" onMouseDown={(event) => event.preventDefault()} onClick={onDismiss}>
            <Icon name="close" className="size-3" />
          </IconButton>
        </div>
      ) : null}
      {visibleMs === null ? null : <NoticeCountdownBar key={`${turn}:${counting}`} remainingMs={visibleMs} paused={!counting} />}
    </div>
  );
}

// frameShape は、知らせの枠の形である。スマホの高さの下限は、指で押せるボタン（44px）の入る高さで、ボタンの無い知らせも、
// 文が2行の知らせも、同じ高さになる。
const frameShape = "sshc-float-notice relative flex min-h-9 max-w-[min(28rem,100%)] items-center gap-2 overflow-hidden rounded-md border bg-toolbar/95 px-3 py-0.5 text-xs text-ink shadow-float backdrop-blur mobile-layout:min-h-12.5";

// textRoom は、ボタンを文の右に置いたままにする、文の幅の下限（10rem）である。これより短い文は、その長さで足りる。
const textRoom = "max-w-max flex-[1_1_10rem]";

// textWrap は、文の折り返し方である。日本語は文節の間で折り、最後の行に1文字だけを残さない。対応していないブラウザでは、
// ふつうに折り返す。長いファイル名やアドレスは、枠からはみ出さないように途中でも折る。
const textWrap = "wrap-anywhere text-pretty [word-break:auto-phrase]";

// FloatNoticeMark は、知らせの先頭の印である。ふつうの知らせには付けない。
function FloatNoticeMark({ tone, waiting }: { tone: FloatNoticeTone; waiting: boolean }) {
  const mark = "size-3.5 shrink-0";
  if (waiting) return <WorkingMark className={`${mark} ${tone === "notice" ? "text-notice-ink" : "text-ink-muted"}`} />;
  switch (tone) {
    case "neutral":
      return null;
    case "success":
      return <Icon name="check" className={`${mark} text-live`} />;
    case "notice":
      return <Icon name="warning" className={`${mark} text-notice-ink`} />;
    case "danger":
      return <Icon name="warning" className={`${mark} text-danger`} />;
  }
}
