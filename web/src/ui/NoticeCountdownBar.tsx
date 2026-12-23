// NoticeCountdownBar は、しばらくして消える知らせの下の端に、消えるまでの残り時間を細い帯で出す。帯は右の端から
// 短くなり、無くなったときに知らせが消える。知らせの枠には relative と overflow-hidden（noticeCountdownFrame）を付ける。
// 数え直すとき（文を替えた、止めていた時計を動かし直した）は、呼び手が key を替えて帯を最初から描き直す。
// 動きを減らす設定では、短くなる動きを描けず残り時間を表せないので出さない。
export function NoticeCountdownBar({ remainingMs, paused = false }: {
  // remainingMs は、帯を描き始めてから知らせが消えるまでの長さ。
  remainingMs: number;
  // paused のあいだは、帯を今の長さで止める。消す時計を止めている知らせが使う。
  paused?: boolean;
}) {
  return (
    <span
      aria-hidden="true"
      data-notice-countdown={paused ? "paused" : "running"}
      className="sshc-notice-countdown pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-accent/60 motion-reduce:hidden"
      style={{ animationDuration: `${Math.max(0, remainingMs)}ms` }}
    />
  );
}

// noticeCountdownFrame は、NoticeCountdownBar を置く知らせの枠に付ける。帯を枠の下の端に置き、角丸からはみ出させない。
export const noticeCountdownFrame = "relative overflow-hidden";
