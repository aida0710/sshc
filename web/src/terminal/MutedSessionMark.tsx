import { useRef } from "react";
import { Presence } from "../ui/Presence";
import { Icon } from "../ui/icons";

// MutedSessionMark は、ミュートしたセッションの行で、名前の後ろに出す印である。ミュートが効いたことと、効いて
// いることを伝える。出入りの動きは index.css の .sshc-muted-mark にある。動かすのは、この行でミュートを切り替えた
// ときだけで、ミュートしたまま行が描き直されたとき（読み込み、ワークスペースを開いたとき）は動かさない。読み上げ
// には、行の状態の文が同じことを伝えるので、印は読み上げから隠す。
export function MutedSessionMark({ muted }: { muted: boolean }) {
  const mutedWhenDrawn = useRef(muted);
  if (!muted) mutedWhenDrawn.current = false;
  return (
    <Presence>
      {muted ? (
        <span aria-hidden="true" data-muted-mark="" {...(mutedWhenDrawn.current ? { "data-settled": "" } : {})}
          className="sshc-muted-mark inline-flex shrink-0 text-ink-faint">
          <Icon name="notificationOff" className="size-3" />
        </span>
      ) : null}
    </Presence>
  );
}
