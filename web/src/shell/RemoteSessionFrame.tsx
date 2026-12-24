import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { type CornerReach, type ScreenCorners, useScreenCorners } from "../android/screenCorners";
import { useTranslate } from "../i18n/context";
import { readableInkOn } from "../theme/accentColor";
import type { RemoteSessionIndicator } from "../theme/remoteSessionIndicator";

// スマホの組み方では、ラベルがヘッダーやターミナルの上のバーに重なるので、アプリの上にラベルの下の端までの余白を空ける。
// 高さは RemoteSessionFrame が測って入れ、index.css のダイアログも同じだけ下げる。ラベルを出さない（表示なし）ときは空けない。
export const remoteSessionTagRoom = "mobile-layout:pt-(--remote-session-tag-room)";
const tagRoomProperty = "--remote-session-tag-room";

// RemoteSessionFrame は、リモートセッションを選んでいる間、画面全体を枠で囲み、上の端にどの sshc エンジンかのラベルを出す。
// indicator が label のときは枠を描かず、ラベルだけを出す。何も出さない設定（none）では、呼ぶ側がこの部品を出さない。
// どの画面にいても、操作の相手がこのマシンではないと分かるようにする。ダイアログの上にも出し、押す場所は持たない。
// 読み上げには［リモートセッション］のボタンが同じことを伝えるので、ここは見た目だけにする。
// body の直下に出す。スマホの組み方ではアプリ全体が position: fixed で重なりの基準になり、その中に置くと、
// body の直下に出るダイアログ（ModalShell）の下に隠れるため。
// color は枠とラベルの色（remoteSessionFrameColor）。null はさし色（テーマの --ui-remote）。ラベルの文字は、その色の上で読める黒か白にする。
// Android のアプリでは、枠の四隅を画面の角の丸みに合わせて丸め、角で枠が切れないようにする。
// connecting は、接続先の答えを待っているか。スマホではサイドバーを閉じているので、待っていることをここでも言う。
export function RemoteSessionFrame({ alias, color, indicator, connecting }: {
  alias: string;
  color: string | null;
  indicator: Exclude<RemoteSessionIndicator, "none">;
  connecting: boolean;
}) {
  const t = useTranslate();
  const corners = useScreenCorners();
  const frameRef = useRef<HTMLDivElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  // ラベルの高さは決まった値にしない。Android のアプリの WebView は、OS のフォントサイズに合わせて文字と行の高さを拡大
  // するので、決まった高さだけ空けると、大きくなったラベルがタイトルを隠す。
  useLayoutEffect(() => {
    const [frame, label] = [frameRef.current, labelRef.current];
    if (frame === null || label === null) return;
    const root = document.documentElement;
    const keepRoom = () => root.style.setProperty(tagRoomProperty, `${frame.clientTop + label.offsetHeight}px`);
    keepRoom();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(keepRoom);
    observer?.observe(label);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(tagRoomProperty);
    };
  }, [indicator]);
  // 入りきらないときは、前置きから先に縮める。どの sshc エンジンを操作しているかを伝えるのは接続名だから。
  // PC の組み方ではラベルのための余白を空けないので、ラベルの真下にセッションの名前が来る。枠の太さだけ上げて
  // 枠と重ね、名前との間を空ける。スマホの組み方では、余白がある。
  const overlapsFrame = indicator === "frame" ? "desktop-layout:-top-[3px]" : "";
  const colors = color === null ? {} : { "--ui-remote": color, "--ui-remote-ink": readableInkOn(color) } as CSSProperties;
  return createPortal(
    <div ref={frameRef} aria-hidden="true" data-remote-session-frame={alias} data-remote-session-indicator={indicator} style={{ ...colors, ...roundedToScreen(corners) }} className={`pointer-events-none fixed inset-0 z-above-dialog ${indicator === "frame" ? "border-[3px] border-remote" : ""}`}>
      <span ref={labelRef} className={`absolute left-1/2 top-0 flex w-max max-w-[70vw] -translate-x-1/2 rounded-b-md bg-remote px-2.5 text-2xs font-semibold leading-[18px] text-remote-ink ${overlapsFrame}`}>
        <span className="min-w-0 truncate">{t(connecting ? "runTarget.frameConnecting" : "runTarget.frameLabel")}</span>
        <span className="max-w-full shrink-0 truncate whitespace-pre">{` ${alias}`}</span>
      </span>
    </div>,
    document.body,
  );
}

function cornerRadius([horizontal, vertical]: CornerReach): string {
  return `${horizontal}px ${vertical}px`;
}

// roundedToScreen は、枠の四隅の丸め（border-radius）を、画面の角の丸みの入り込みに合わせる。ブラウザでは丸めない。
function roundedToScreen(corners: ScreenCorners | null): CSSProperties {
  if (corners === null) return {};
  return {
    borderTopLeftRadius: cornerRadius(corners.topLeft),
    borderTopRightRadius: cornerRadius(corners.topRight),
    borderBottomRightRadius: cornerRadius(corners.bottomRight),
    borderBottomLeftRadius: cornerRadius(corners.bottomLeft),
  };
}
