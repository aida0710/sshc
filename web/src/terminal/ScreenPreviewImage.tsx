import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import type { ScreenPreview, ScreenPreviewRun } from "./screenPreview";
import { screenPreviewFit, type ScreenPreviewFit } from "./screenPreviewFit";

// ScreenPreviewImage は、ターミナルの1画面の写し（ScreenPreview）を、置いた枠に縮めて描く。字は普通の
// 大きさ（text-3xs）で1画面の幅に並べ、全体を transform で枠の幅まで縮める。字の大きさを小さくしないのは、
// ブラウザが最小の字の大きさ（Android の WebView では 8px）より小さく描かないためである。transform で縮めると、
// そのまま広げる動きにも使える（SessionOverview）。
//
// 枠の内側には、ターミナルが字の周りに置く余白を同じ比で置き、行はその内側の高さにちょうど収まるように並べる。
// 余白が無いと、1行目と左の端の字が、枠の線と角で切れる。枠はターミナルの枠と同じ縦横の比なので、行はターミナルと
// 同じ所に並び、タイルとターミナルのあいだを動かしても行がずれない。字の形は縦横に引き伸ばさない。
// タイルのボタンの中に置くので、要素は span だけで組む。
export function ScreenPreviewImage({ preview, inset }: {
  preview: ScreenPreview;
  // inset は、ターミナルが字の周りに置く余白の、ターミナルの枠の中の幅に対する比（TerminalFrame の inset）。
  inset: number;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const screen = useRef<HTMLSpanElement>(null);
  const fit = useFit({ frame, screen, rows: preview.rows.length, inset });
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
          left: `${fit.paddingPx}px`,
          bottom: `${fit.paddingPx}px`,
          transform: `scale(${fit.scale})`,
          ...(fit.lineHeightPx === null ? {} : { lineHeight: `${fit.lineHeightPx}px` }),
          ...(preview.fontFamily === undefined ? {} : { fontFamily: preview.fontFamily }),
        }}
        className="absolute block origin-bottom-left select-none whitespace-pre font-mono text-3xs leading-tight"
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

// useFit は、screen を frame に収める倍率と行の高さと余白である。幅は transform を含まない配置の幅で測る。全体表示の
// 広がる動きのあいだも、外側の transform に引きずられて変わらないようにするためである。
function useFit({ frame, screen, rows, inset }: {
  frame: RefObject<HTMLElement | null>;
  screen: RefObject<HTMLElement | null>;
  rows: number;
  inset: number;
}): ScreenPreviewFit {
  const [fit, setFit] = useState<ScreenPreviewFit>({ scale: 1, lineHeightPx: null, paddingPx: 0 });
  useLayoutEffect(() => {
    const outer = frame.current;
    const inner = screen.current;
    if (outer === null || inner === null) return;
    const measure = () => {
      if (inner.offsetWidth === 0 || outer.clientWidth === 0) return;
      setFit(screenPreviewFit({ frameWidth: outer.clientWidth, frameHeight: outer.clientHeight, screenWidth: inner.offsetWidth, rows, inset }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [frame, inset, rows, screen]);
  return fit;
}
