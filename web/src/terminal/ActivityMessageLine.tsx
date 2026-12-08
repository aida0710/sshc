import { Tag } from "../ui/Tag";
import type { ActivityGroup, ActivityMessage } from "./sessionActivity";

// 枠で囲む文の色。待っているものは注意の色、失敗したものは赤の地にする。
const framedTones = {
  blocked: "border-notice-line bg-notice",
  failed: "border-danger/40 bg-danger/10",
} as const;

// ActivityMessageLine は、プログラムの最新の文である。待っているものと失敗したものは枠で囲んで2行まで、ほかは
// 小さなカプセルに1行で出し、入りきらない分は「…」にする。全文は載せたときの吹き出しで読める。
export function ActivityMessageLine({ message, group, tooltip }: { message: ActivityMessage; group: ActivityGroup; tooltip: boolean }) {
  if (message.framed) {
    const tone = group === "blocked" ? framedTones.blocked : framedTones.failed;
    return (
      <span title={tooltip ? message.text : undefined} data-activity-message="framed" className={`mt-1 mb-0.5 block rounded-md border px-2 py-1 text-xs leading-4 text-ink ${tone}`}>
        {/* 2行で切るのは中の字だけにする。枠に付けると、3行目が枠の余白に半分見える。 */}
        <span className="line-clamp-2">{message.text}</span>
      </span>
    );
  }
  return (
    <span data-activity-message="capsule" className="mt-1 mb-0.5 flex min-w-0">
      <Tag truncate tooltip={tooltip}>{message.text}</Tag>
    </span>
  );
}
