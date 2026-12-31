import { Fragment, useLayoutEffect, useRef, type CSSProperties } from "react";
import { useElementWidth } from "../ui/useElementWidth";
import type { SFTPCrumb } from "./sftpSource";

// 縮めた名前に残す長さ（文字数。省略の「…」も含む）。途中のフォルダは、前後のフォルダと見分けられる長さ。
const shortestParentLength = 6;
// 今いるフォルダは、何のフォルダか読める長さ。
const shortestCurrentLength = 16;
// 途中のフォルダの縮みやすさ（今いるフォルダを1とする）。途中がすべて下限まで縮むまで、今いるフォルダの縮みが
// ブラウザの幅の刻み（1/64px）より小さくなり、名前が切れない大きさにする。
const parentShrink = 1_000_000;

// crumbShrink は、パスが入りきらないときに、名前をどこまで縮めるか。下限より短い名前は縮めず、下限の幅へ広げもしない。
function crumbShrink(label: string, isCurrent: boolean): CSSProperties {
  const shortestLength = isCurrent ? shortestCurrentLength : shortestParentLength;
  if (label.length <= shortestLength) return { flexShrink: 0 };
  // 0.5rem は、名前の左右の余白（px-1）。1px は、幅の端数が切り捨てられて、もう1文字省略されるのを防ぐ。
  return { flexShrink: isCurrent ? 1 : parentShrink, minWidth: `calc(${shortestLength}ch + 0.5rem + 1px)` };
}

// SFTPBreadcrumbs は、PC の画面で、今いる場所をフォルダごとに押せるパスとして出す。入りきらないときは途中の名前から
// 縮め、下限まで縮めても入らなければ、今いるフォルダが見える右端から横にスクロールする。名前の無い所を押すと、パスの
// 入力に替わる。
export function SFTPBreadcrumbs({ crumbs, path, label, disabled, onMove, onEdit }: {
  crumbs: SFTPCrumb[];
  path: string;
  // label は、読み上げの名前。
  label: string;
  disabled: boolean;
  onMove: (path: string) => void;
  onEdit: () => void;
}) {
  const bar = useRef<HTMLElement>(null);
  const width = useElementWidth(bar);
  // 場所か幅が変わったときだけ右端へ動かす。途中のフォルダを見るために左へスクロールした位置は、そのままにする。
  useLayoutEffect(() => {
    if (bar.current !== null) bar.current.scrollLeft = bar.current.scrollWidth;
  }, [path, width]);
  return (
    <nav ref={bar} aria-label={label} title={path} onClick={(event) => { if (event.target === event.currentTarget && !disabled) onEdit(); }}
      className="flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap font-mono text-xs">
      {crumbs.map((crumb, index) => {
        const isCurrent = index === crumbs.length - 1;
        const style = crumbShrink(crumb.label, isCurrent);
        return (
          <Fragment key={crumb.path}>
            {/* A root such as "/" or "C:/" already ends in a slash, so the next name follows it directly. */}
            {index > 0 && !crumbs[index - 1]!.label.endsWith("/") ? <span aria-hidden="true" className="shrink-0 px-0.5 text-ink-faint">/</span> : null}
            {isCurrent ? <span aria-current="location" style={style} className="truncate px-1 py-1.5 font-medium text-ink" title={crumb.path}>{crumb.label}</span>
              : <button type="button" disabled={disabled} onClick={() => onMove(crumb.path)} style={style}
                className="sshc-focus-inset truncate rounded-md px-1 py-1.5 text-ink-muted hover:bg-hover hover:text-ink" title={crumb.path}>{crumb.label}</button>}
          </Fragment>
        );
      })}
    </nav>
  );
}
