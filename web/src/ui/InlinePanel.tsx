import { useEffect, useRef, type ReactNode } from "react";

// InlinePanel は、ダイアログを使わずに、押した所の下に出すものを包む。行が自分の下に開くもの（フォーム、鍵、今のコードの
// 前後）や、ボタンのすぐ下に出す失敗と結果に使う。押した行やボタンは画面の下の端にあることがあるので、出たときに
// 見える所までスクロールする。
export function InlinePanel({ children, className = "" }: { children: ReactNode; className?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return <div ref={panel} className={`scroll-my-3 ${className}`}>{children}</div>;
}
