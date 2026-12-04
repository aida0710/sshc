// ProgressLine は、どこまで進んだかを見せる細い線である（ペインのヘッダーの下、SFTP の転送の行）。進んだ分を光る線で
// 出す。percent が null なら、どこまでか分からない作業として、尾を引く光を流す。色は文字の色から作るので、置く側が
// text-* で決める。見た目は index.css の .sshc-progress-line が描く。
export function ProgressLine({ label, percent, className = "" }: { label: string; percent: number | null; className?: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(percent === null ? {} : { "aria-valuenow": percent })}
      className={`sshc-progress-line ${className}`}
    >
      {percent === null ? <div data-progress="indeterminate" /> : <div data-progress="amount" style={{ width: `${percent}%` }} />}
    </div>
  );
}
