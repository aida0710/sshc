import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { useTranslate } from "../i18n/context";
import { useReducedMotion } from "../theme/motionContext";
import { IconButton } from "../ui/IconButton";
import { Icon } from "../ui/icons";
import { useDismissibleLayer } from "../ui/useDismissibleLayer";
import type { ScreenPreviewStore } from "./screenPreviewStore";
import { activityRowKey, type ActivitySession } from "./sessionActivity";
import { isSessionOffline } from "./offlineCover";
import { boxWithin, previewAspect, previewTextArea, sessionOverviewMotion, type Box } from "./sessionOverviewMotion";
import { SessionOverviewFlight, type Flight } from "./SessionOverviewFlight";
import { SessionOverviewTile } from "./SessionOverviewTile";
import type { SessionOverviewControls } from "./useSessionOverview";

// SessionOverview は、スマホで、開いているセッションの縮小画面をタイルで並べる全体表示である。ターミナルの
// 上のバーの名前を押すと開き、タイルを押すとそのセッションへ移る。並びはサイドバーと同じ（ワークスペースの順）。
//
// 縮小画面は、開いたときに1回だけ読む（screenPreviewStore）。開いているあいだに出力を追い続けない。
//
// 動き（sessionOverviewMotion が "zoom" のとき）: 開くと、出ていたターミナルの画面が自分のタイルへ縮み、ほかは
// 短いフェードで現れる。選ぶと、そのタイルの縮小画面がターミナルの枠いっぱいに広がり、ほかはフェードで消える。
// 選ばずに閉じたときは、出ていたセッションのタイルが広がって戻る。"fade" のときと、動きを減らす設定のときは、
// 広がる・縮む動きを付けない。チャットがターミナルを覆っていたセッションも、フェードだけにする。長さと曲線は
// index.css の .sshc-session-overview にある。
export function SessionOverview({ controls, entries, previews }: {
  controls: SessionOverviewControls;
  // entries は、並べるセッション（今のエンジンの、サイドバーに出ているもの）。
  entries: readonly ActivitySession[];
  previews: ScreenPreviewStore;
}) {
  if (controls.state.phase === "closed") return null;
  return <OpenSessionOverview controls={controls} entries={entries} previews={previews} />;
}

// 全体表示は、ターミナルの画面（TerminalScreen）の枠いっぱいに重ねる。動かす位置は、その左上から測る
// （useSessionOverview の measureOrigin と同じ）。
function OpenSessionOverview({ controls, entries, previews }: {
  controls: SessionOverviewControls;
  entries: readonly ActivitySession[];
  previews: ScreenPreviewStore;
}) {
  const t = useTranslate();
  const headingId = useId();
  const { state } = controls;
  const leaving = state.phase === "leaving";
  const shownKey = state.phase === "closed" ? null : state.shownKey;
  const origin = state.phase === "closed" ? null : state.origin;
  const reducedMotion = useReducedMotion();
  const zooms = sessionOverviewMotion === "zoom" && !reducedMotion;
  const layer = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const shownButton = useRef<HTMLButtonElement>(null);
  const tilePreviews = useRef(new Map<string, HTMLElement>());
  // 縮小画面は開いたときの画面にし、開いているあいだは替えない。
  const [shots] = useState(() => new Map(entries.map((entry) => [activityRowKey(entry), previews.read(activityRowKey(entry))] as const)));
  const [flight, setFlight] = useState<Flight | null>(null);

  useDismissibleLayer({
    open: !leaving,
    containerRefs: [panel],
    onDismiss: () => leave(null),
    initialFocusRef: shownButton,
    closeOnOutside: false,
    trapFocus: true,
  });

  // 開くとき: 出ていたターミナルの画面を、そのタイルへ縮める。タイルが一覧の外にあれば、先に見える所へ送る。
  useLayoutEffect(() => {
    const tile = shownKey === null ? undefined : tilePreviews.current.get(shownKey);
    if (!zooms || origin === null || shownKey === null || tile === undefined || shots.get(shownKey)?.underChat === true) return;
    revealInList(tile.closest("li") ?? tile, list.current);
    const to = boxIn(tile, layer.current);
    if (to !== null) setFlight({ key: shownKey, direction: "in", origin, tile: to });
    // 開いたときに1度だけ動かす。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useFinishWhenSettled({ leaving, layer, onSettled: controls.finish });

  // leave は、選んだセッション（選ばずに閉じたら null）へ向けて閉じる。選んだタイル（選ばなければ出ていたタイル）
  // の縮小画面を、ターミナルの枠へ広げる。
  function leave(chosenKey: string | null) {
    const key = chosenKey ?? shownKey;
    const tile = key === null ? undefined : tilePreviews.current.get(key);
    const tileBox = tile === undefined ? null : boxIn(tile, layer.current);
    const terminalBox = controls.measureOrigin();
    const coveredByChat = key !== null && shots.get(key)?.underChat === true;
    setFlight(zooms && !coveredByChat && key !== null && tileBox !== null && terminalBox !== null ? { key, direction: "out", origin: terminalBox, tile: tileBox } : null);
    if (chosenKey === null) controls.close();
    else controls.choose(chosenKey);
  }

  const aspect = { "--session-overview-aspect": String(previewAspect(origin)) } as CSSProperties;
  const flightSession = flight === null ? undefined : entries.find((entry) => activityRowKey(entry) === flight.key)?.session;
  const area = previewTextArea(origin);
  return (
    <div ref={layer} className="absolute inset-0 z-40" inert={leaving}>
      <section
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        data-leaving={leaving ? "" : undefined}
        className="sshc-session-overview absolute inset-0 flex flex-col bg-canvas"
      >
        <div className="flex h-[54px] shrink-0 items-center gap-1.5 pl-0.5 pr-1.5">
          <IconButton label={t("terminal.sessionOverviewClose")} size="bar" onClick={() => leave(null)}>
            <Icon name="close" className="size-5" />
          </IconButton>
          <h2 id={headingId} className="min-w-0 truncate text-base font-semibold text-ink">{t("terminal.sessionOverviewTitle")}</h2>
        </div>
        <ul ref={list} style={aspect} className="grid min-h-0 flex-1 auto-rows-min grid-cols-2 gap-x-2.5 gap-y-3 overflow-y-auto overscroll-contain px-2 pb-4 pt-1">
          {entries.map((entry) => {
            const key = activityRowKey(entry);
            return (
              <SessionOverviewTile
                key={key}
                entry={entry}
                preview={shots.get(key) ?? null}
                area={area}
                current={key === shownKey}
                hidden={flight?.key === key}
                buttonRef={key === shownKey ? shownButton : undefined}
                previewRef={(element) => {
                  if (element === null) tilePreviews.current.delete(key);
                  else tilePreviews.current.set(key, element);
                }}
                onChoose={() => leave(key)}
              />
            );
          })}
        </ul>
      </section>
      {flight === null ? null : (
        <SessionOverviewFlight
          key={`${flight.direction}\n${flight.key}`}
          flight={flight}
          preview={shots.get(flight.key) ?? null}
          offline={flightSession !== undefined && isSessionOffline(flightSession)}
          // 縮み終わったら、タイルの中の縮小画面に替える。広がる動きは、全体表示ごと片付くまで残す。
          onLanded={flight.direction === "in" ? () => setFlight(null) : undefined}
        />
      )}
    </div>
  );
}

// revealInList は、タイルが一覧の見える所に入るまで、一覧だけをスクロールする。scrollIntoView は、はみ出しを
// 隠しているだけの外側の枠（アプリの画面）までスクロールしてしまうので使わない。
function revealInList(tile: HTMLElement, scroller: HTMLElement | null) {
  if (scroller === null) return;
  const view = scroller.getBoundingClientRect();
  const item = tile.getBoundingClientRect();
  if (item.bottom > view.bottom) scroller.scrollTop += item.bottom - view.bottom;
  else if (item.top < view.top) scroller.scrollTop -= view.top - item.top;
}

// boxIn は、要素の今の位置と大きさを、全体表示の枠の左上から測る。
function boxIn(element: HTMLElement, frame: HTMLElement | null): Box | null {
  if (frame === null) return null;
  return boxWithin(element.getBoundingClientRect(), frame.getBoundingClientRect());
}

// useFinishWhenSettled は、閉じる動き（全体のフェードと、広がる縮小画面）が終わったら onSettled を呼ぶ。待つのは
// 終わりのある動きだけにする（タイルの中の回る印のように終わらない動きは待たない）。動きが無ければすぐ呼ぶ。
function useFinishWhenSettled({ leaving, layer, onSettled }: {
  leaving: boolean;
  layer: RefObject<HTMLElement | null>;
  onSettled: () => void;
}) {
  const settled = useRef(onSettled);
  settled.current = onSettled;
  useEffect(() => {
    if (!leaving) return;
    const motions = finiteMotionsIn(layer.current);
    if (motions.length === 0) {
      settled.current();
      return;
    }
    let current = true;
    void Promise.allSettled(motions.map((motion) => motion.finished)).then(() => {
      if (current) settled.current();
    });
    return () => {
      current = false;
    };
  }, [layer, leaving]);
}

// finiteMotionsIn は、全体表示の中で動いている、終わりのある動きである。先に位置を読み、変えた見た目の動きを
// 始めさせてから集める。見えていないタブでは動きが進まないので、待たない。
function finiteMotionsIn(layer: HTMLElement | null): Animation[] {
  if (layer === null || document.hidden || typeof layer.getAnimations !== "function") return [];
  layer.getBoundingClientRect();
  return layer.getAnimations({ subtree: true }).filter((motion) => motion.effect?.getComputedTiming().endTime !== Infinity);
}
