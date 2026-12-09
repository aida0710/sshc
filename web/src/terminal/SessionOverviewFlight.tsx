import { useLayoutEffect, useRef } from "react";
import type { ScreenPreview } from "./screenPreview";
import { ScreenPreviewImage } from "./ScreenPreviewImage";
import { flightTransform, previewTextArea, type Box, type TerminalFrame } from "./sessionOverviewMotion";

// Flight は、縮小画面をタイルの外で動かす1回の動きである。in はターミナルの枠（origin）からタイル（tile）へ縮め、
// out はタイルからターミナルの枠へ広げる。key は、動かすセッション（activityRowKey）。
export type Flight = { key: string; direction: "in" | "out"; origin: TerminalFrame; tile: Box };

// SessionOverviewFlight は、縮小画面をターミナルの枠の大きさに置き、タイルに重なる形とのあいだを transform で
// 動かす。どちらの向きも大きいほうの形で描くので、広げる途中で字がぼやけない。タイルの一覧はスクロールする枠で
// 切られるので、一覧の外（全体表示の枠の上）で動かす。
//
// 長さと曲線は、index.css の .sshc-session-overview-flight の transition にある。動き始めの形で一度描かせてから
// transform を替えるので、その形から動き出す。onLanded は、動き終わったとき（動きが無ければすぐ）に呼ぶ。
export function SessionOverviewFlight({ flight, preview, offline, onLanded }: {
  flight: Flight;
  preview: ScreenPreview | null;
  // offline は、動かすセッションが今は生きていないか（タイルと同じく薄くする）。
  offline: boolean;
  onLanded: (() => void) | undefined;
}) {
  const element = useRef<HTMLDivElement>(null);
  const landed = useRef(onLanded);
  landed.current = onLanded;
  const atTile = flightTransform(flight.origin, flight.tile);
  // 動き始めの形は、描く時の style で置く。effect で置くと、先に動いたほかの effect（ターミナルの大きさ合わせ）が
  // 位置を読んだときに、transform の無い形で一度描かれ、そこから動き出してしまう。
  const start = flight.direction === "in" ? "none" : atTile;
  const end = flight.direction === "in" ? atTile : "none";
  useLayoutEffect(() => {
    const flying = element.current;
    if (flying === null) return;
    flying.getBoundingClientRect();
    flying.style.transform = end;
    const motions = typeof flying.getAnimations === "function" ? flying.getAnimations() : [];
    let current = true;
    void Promise.allSettled(motions.map((motion) => motion.finished)).then(() => {
      if (current) landed.current?.();
    });
    return () => {
      current = false;
    };
  }, [end]);
  const { left, top, width, height } = flight.origin;
  return (
    <div
      ref={element}
      aria-hidden="true"
      data-session-overview-flight={flight.direction}
      style={{ left, top, width, height, transform: start }}
      className="sshc-session-overview-flight pointer-events-none absolute overflow-hidden rounded-card border border-line bg-term-bg"
    >
      {preview === null ? null : <ScreenPreviewImage preview={preview} area={previewTextArea(flight.origin)} offline={offline} />}
    </div>
  );
}
