import { Presence } from "../ui/Presence";
import { Icon } from "../ui/icons";

// MutedSessionMark は、ミュートしたセッションの行で、名前の後ろに出す印である。ミュートが効いたことと、効いて
// いることを伝える。出入りの動きは index.css の .sshc-muted-mark にある。読み上げには、行の状態の文が同じことを
// 伝えるので、印は読み上げから隠す。
export function MutedSessionMark({ muted }: { muted: boolean }) {
  return (
    <Presence>
      {muted ? (
        <span aria-hidden="true" data-muted-mark="" className="sshc-muted-mark inline-flex shrink-0 text-ink-faint">
          <Icon name="notificationOff" className="size-3" />
        </span>
      ) : null}
    </Presence>
  );
}
