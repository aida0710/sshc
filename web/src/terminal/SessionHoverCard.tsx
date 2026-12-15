import { useLayoutEffect, useRef } from "react";
import { useTranslate } from "../i18n/context";
import { CopyButton } from "../ui/CopyButton";
import { ProgressLine } from "../ui/ProgressLine";
import type { HoverCardChild, HoverCardProgress, SessionHoverCardContent } from "./sessionHoverCardContent";

// カードの幅。長い文は折り返して全部出すので、サイドバーより少し広くし、1行に入る字を増やす。
const cardWidthPx = 300;
// サイドバーとカードのあいだ。サイドバーの端の線とカードの影が重ならない幅にする。
const sidebarGapPx = 8;
// 画面の端とカードのあいだに残す幅。
const edgePx = 8;

// SessionHoverCard は、サイドバーのセッションの行の右に出すカードである。行には入らない中の様子（作業フォルダ、
// プログラムの文の全部、進み具合）を出す。Claude Code のセッションでは、その Claude Code のセッション ID をコピーする
// ボタンも出す。ボタンのほかを押すとそのセッションへ移る。キーボードのフォーカスは行に残す。
//
// 出入りの動きは index.css の .sshc-session-hover-card にある。行の側を起点に広がり、別の行へ替わるときは
// 縦に滑って移る。替わるときの中身は、すぐに入れ替える。薄くしてから出し直すと、滑っているあいだ空の枠が見えるため
// である。
export function SessionHoverCard({ content, anchor, onSelect, onPointerEnter, onPointerLeave }: {
  content: SessionHoverCardContent;
  anchor: HTMLElement;
  onSelect: () => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  // 中身の高さが変わるたびに置き直すので、依存を付けずに描くたびに測る。
  useLayoutEffect(() => {
    if (card.current !== null) placeBesideRow(card.current, anchor);
  });
  return (
    <div
      ref={card}
      role="tooltip"
      data-session-hover-card=""
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onClick={onSelect}
      style={{ width: cardWidthPx }}
      className="sshc-session-hover-card fixed z-40 cursor-pointer overflow-y-auto rounded-lg border border-line bg-card px-3 py-2.5 text-xs leading-relaxed text-ink shadow-float [overflow-wrap:anywhere] hover:border-control-line"
    >
      <HoverCardBody content={content} />
    </div>
  );
}

// placeBesideRow は、カードを行の右（サイドバーの外）に置き、画面からはみ出さないよう上下と左右を寄せる。広がる
// 起点は行の側の、行の高さの真ん中にする。
function placeBesideRow(card: HTMLElement, anchor: HTMLElement) {
  const row = anchor.getBoundingClientRect();
  const sidebarRight = (anchor.closest("nav") ?? anchor).getBoundingClientRect().right;
  const maxHeight = window.innerHeight - edgePx * 2;
  card.style.maxHeight = `${maxHeight}px`;
  const height = Math.min(card.offsetHeight, maxHeight);
  const left = Math.max(edgePx, Math.min(sidebarRight + sidebarGapPx, window.innerWidth - cardWidthPx - edgePx));
  const top = Math.max(edgePx, Math.min(row.top, window.innerHeight - height - edgePx));
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
  card.style.transformOrigin = `0 ${row.top + row.height / 2 - top}px`;
}

// HoverCardBody は、カードの中身である。進み具合の棒は、プログラムの文のすぐ下（子の記録の上）に置く。プログラムが
// OSC 7501 で何も言わず、OSC 9;4 で進み具合だけを言うときは、作業フォルダの下に置く。
function HoverCardBody({ content }: { content: SessionHoverCardContent }) {
  const { program, progress } = content;
  const progressBar = progress === null ? null : <HoverCardProgressBar progress={progress} />;
  return (
    <div className="flex flex-col gap-0.5">
      <p className={`text-ui font-medium leading-[18px] ${content.titleFont}`}>{content.title}</p>
      <p className="text-2xs text-ink-faint">{content.place}</p>
      {content.workingDirectory === null ? null : (
        <p data-hover-card-directory="" className="font-mono text-2xs text-ink-faint">{content.workingDirectory}</p>
      )}
      {content.status === null ? null : <p className={`mt-1.5 ${content.status.tone}`}>{content.status.text}</p>}
      {program === null ? progressBar : (
        <div data-hover-card-program="" className="mt-1.5 border-t border-line pt-1.5">
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            {program.name === null ? null : <span className="font-medium">{program.name}</span>}
            <span className={program.state.tone}>{program.state.text}</span>
          </p>
          {program.title === null ? null : <p className="font-medium">{program.title}</p>}
          {program.message === null ? null : <p data-hover-card-message="" className="whitespace-pre-wrap text-ink-muted">{program.message}</p>}
          {progressBar}
          {content.children.length === 0 ? null : <HoverCardChildren items={content.children} />}
          {program.conversationId === null ? null : <HoverCardConversationId id={program.conversationId} />}
        </div>
      )}
      {content.notification === null ? null : <p className="mt-1.5 text-notice-ink">{content.notification}</p>}
    </div>
  );
}

// HoverCardConversationId は、Claude Code の会話の番号（Claude Code の言うセッション ID）をコピーするボタンである。
// ほかの Claude Code から、このセッションの Claude Code を名指しするときに使う。カードは押すとセッションへ移るので、
// ボタンを押したことはカードへ伝えない。
function HoverCardConversationId({ id }: { id: string }) {
  return (
    <div data-hover-card-conversation-id="" className="mt-1.5 cursor-default" onClick={(event) => event.stopPropagation()}>
      <CopyButton value={id} labelKey="copy.claudeCodeSessionId" />
    </div>
  );
}

function HoverCardProgressBar({ progress }: { progress: HoverCardProgress }) {
  const t = useTranslate();
  return (
    <div className={`mt-1.5 flex items-center gap-2 ${progress.tone}`}>
      <ProgressLine label={progress.label} percent={progress.percent} className="grow" />
      {progress.percent === null ? null : <span className="shrink-0 text-2xs tabular-nums">{t("terminal.hoverCardPercent", { percent: String(progress.percent) })}</span>}
    </div>
  );
}

// HoverCardChildren は、プログラムの中の子（サブエージェントなど）を、親の下に線を引いて並べる。子は親と同じ
// プログラムなので、名前（app）は書かない。後から読めた子は、短いフェードで出す。
function HoverCardChildren({ items }: { items: readonly HoverCardChild[] }) {
  const t = useTranslate();
  return (
    <ul aria-label={t("terminal.hoverCardChildren")} data-hover-card-children="" className="sshc-session-hover-card-children mt-1.5 flex flex-col gap-1 border-l border-line pl-2.5">
      {items.map((child) => (
        <li key={child.id} data-hover-card-child={child.id}>
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            <span>{child.name}</span>
            <span className={child.state.tone}>{child.state.text}</span>
            {child.progress === null ? null : <span className="text-2xs tabular-nums text-ink-faint">{t("terminal.hoverCardPercent", { percent: String(child.progress) })}</span>}
          </p>
          {child.message === null ? null : <p className="whitespace-pre-wrap text-ink-muted">{child.message}</p>}
        </li>
      ))}
    </ul>
  );
}
