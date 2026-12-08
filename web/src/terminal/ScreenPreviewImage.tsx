import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { ScreenPreview, ScreenPreviewRun } from "./screenPreview";

// ScreenPreviewImage は、ターミナルの1画面の写し（ScreenPreview）を、置いた枠いっぱいに縮めて描く。字は普通の
// 大きさ（text-3xs）で1画面の幅に並べ、全体を transform で枠の幅まで縮める。字の大きさを小さくしないのは、
// ブラウザが最小の字の大きさ（Android の WebView では 8px）より小さく描かないためである。transform で縮めると、
// そのまま広げる動きにも使える（SessionOverview）。
//
// 行の高さは、縮めたあとの全部の行が枠の高さにちょうど収まるように決める。枠はターミナルの枠と同じ縦横の比なので、
// 行はターミナルと同じ所に並び、タイルとターミナルのあいだを動かしても行がずれない。字の形は縦横に引き伸ばさない。
// タイルのボタンの中に置くので、要素は span だけで組む。
export function ScreenPreviewImage({ preview }: { preview: ScreenPreview }) {
  const frame = useRef<HTMLSpanElement>(null);
  const screen = useRef<HTMLSpanElement>(null);
  const fit = useFit({ frame, screen, rows: preview.rows.length });
  const frameColours: CSSProperties = {
    ...(preview.background === undefined ? {} : { backgroundColor: preview.background }),
    ...(preview.foreground === undefined ? {} : { color: preview.foreground }),
  };
  return (
    <span ref={frame} aria-hidden="true" data-screen-preview="" style={frameColours} className="relative block size-full overflow-hidden bg-term-bg">
      <span
        ref={screen}
        style={{
          width: `${preview.cols}ch`,
          transform: `scale(${fit.scale})`,
          ...(fit.lineHeightPx === null ? {} : { lineHeight: `${fit.lineHeightPx}px` }),
          ...(preview.fontFamily === undefined ? {} : { fontFamily: preview.fontFamily }),
        }}
        className="absolute bottom-0 left-0 block origin-bottom-left select-none whitespace-pre font-mono text-3xs leading-tight"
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

type Fit = { scale: number; lineHeightPx: number | null };

// useFit は、screen を frame に収める倍率と行の高さである。幅は transform を含まない配置の幅で測る。全体表示の
// 広がる動きのあいだも、外側の transform に引きずられて変わらないようにするためである。
function useFit({ frame, screen, rows }: {
  frame: RefObject<HTMLElement | null>;
  screen: RefObject<HTMLElement | null>;
  rows: number;
}): Fit {
  const [fit, setFit] = useState<Fit>({ scale: 1, lineHeightPx: null });
  useLayoutEffect(() => {
    const outer = frame.current;
    const inner = screen.current;
    if (outer === null || inner === null) return;
    const measure = () => {
      if (inner.offsetWidth === 0 || outer.clientWidth === 0) return;
      const scale = outer.clientWidth / inner.offsetWidth;
      setFit({ scale, lineHeightPx: rows === 0 ? null : outer.clientHeight / rows / scale });
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [frame, rows, screen]);
  return fit;
}
