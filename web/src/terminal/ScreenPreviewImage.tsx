import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { ScreenPreview, ScreenPreviewRun } from "./screenPreview";
import { screenPreviewFit, type ScreenPreviewFit, type ScreenTextArea } from "./screenPreviewFit";

// ScreenPreviewImage は、ターミナルの1画面の写し（ScreenPreview）を、置いた枠に縮めて描く。字は普通の
// 大きさ（text-3xs）で1画面の幅に並べ、全体を transform で枠の幅まで縮める。字の大きさを小さくしないのは、
// ブラウザが最小の字の大きさ（Android の WebView では 8px）より小さく描かないためである。transform で縮めると、
// そのまま広げる動きにも使える（SessionOverview）。
//
// 字は、ターミナルが字を描く領域（ScreenTextArea）と同じ比の所に、同じ比の幅と高さで並べる。左と上には字の周りの
// 余白が入るので、1行目と左の端の字が、枠の線と角で切れない。右と下にはスクロールバーの列とマスの余りの分が空くので、
// 広がりきった字は、ターミナルの字より横に広がらない。枠はターミナルの枠と同じ縦横の比なので、行はターミナルと同じ所に
// 並び、タイルとターミナルのあいだを動かしても字がずれない。字の形は縦横に引き伸ばさない。
// タイルのボタンの中に置くので、要素は span だけで組む。
export function ScreenPreviewImage({ preview, area, offline }: {
  preview: ScreenPreview;
  // area は、ターミナルが字を描く領域の比（previewTextArea）。
  area: ScreenTextArea;
  // offline は、セッションが今は生きていないか（offlineCoverFor）。ターミナルと同じく薄くする。広がってターミナルに
  // 替わるときに、明るい縮小画面から薄いターミナルへ急に変わらないためでもある。
  offline: boolean;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const screen = useRef<HTMLSpanElement>(null);
  const fit = useFit({ frame, screen, rows: preview.rows.length, area });
  const frameColours: CSSProperties = {
    ...(preview.background === undefined ? {} : { backgroundColor: preview.background }),
    ...(preview.foreground === undefined ? {} : { color: preview.foreground }),
  };
  return (
    <span ref={frame} aria-hidden="true" data-screen-preview="" {...(offline ? { "data-offline": "" } : {})} style={frameColours} className="sshc-terminal-dimmable relative block size-full overflow-hidden bg-term-bg">
      <span
        ref={screen}
        style={{
          width: `${preview.cols}ch`,
          left: `${fit.leftPx}px`,
          top: `${fit.topPx}px`,
          transform: `scale(${fit.scale})`,
          ...(fit.lineHeightPx === null ? {} : { lineHeight: `${fit.lineHeightPx}px` }),
          ...(preview.fontFamily === undefined ? {} : { fontFamily: preview.fontFamily }),
        }}
        className="absolute block origin-top-left select-none whitespace-pre font-mono text-3xs leading-tight"
      >
        {preview.rows.map((runs, row) => (
          // 行は並びの位置で見分ける。写しは開くたびに作り直し、行が入れ替わることは無い。
          <span key={row} className="block">{runs.length === 0 ? " " : runs.map((run, index) => <PreviewRun key={index} run={run} />)}</span>
        ))}
      </span>
    </span>
  );
}

function PreviewRun({ run }: { run: ScreenPreviewRun }) {
  const style: CSSProperties = {
    ...(run.colour === undefined ? {} : { color: run.colour }),
    ...(run.fill === undefined ? {} : { backgroundColor: run.fill }),
    ...(run.bold ? { fontWeight: "bold" } : {}),
    ...(run.dim ? { opacity: 0.5 } : {}),
  };
  return <span style={style}>{run.text}</span>;
}

// useFit は、screen を frame に収める倍率と行の高さと置く所である。幅は transform を含まない配置の幅で測る。全体表示の
// 広がる動きのあいだも、外側の transform に引きずられて変わらないようにするためである。
function useFit({ frame, screen, rows, area }: {
  frame: RefObject<HTMLElement | null>;
  screen: RefObject<HTMLElement | null>;
  rows: number;
  area: ScreenTextArea;
}): ScreenPreviewFit {
  const [fit, setFit] = useState<ScreenPreviewFit>({ scale: 1, lineHeightPx: null, leftPx: 0, topPx: 0 });
  const { left, top, width, height } = area;
  useLayoutEffect(() => {
    const outer = frame.current;
    const inner = screen.current;
    if (outer === null || inner === null) return;
    const measure = () => {
      if (inner.offsetWidth === 0 || outer.clientWidth === 0) return;
      setFit(screenPreviewFit({ frameWidth: outer.clientWidth, frameHeight: outer.clientHeight, screenWidth: inner.offsetWidth, rows, area: { left, top, width, height } }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [frame, height, left, rows, screen, top, width]);
  return fit;
}
