import { useState, type ReactNode } from "react";

// Fold は、下に開く部分を、高さを変えて出し入れする（index.css の .sshc-fold）。続きの行を押し下げる速さが、中身の
// 出る速さとそろうので、どこが開いたかを目で追える。閉じた中身は見えず、押す・読み上げる・文字を探すの対象にもならない。
// 中身は1度開くまで描かない。開いたときにだけ取りに行くもの（画像など）を入れられるようにするためである。
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  const [everOpened, setEverOpened] = useState(open);
  if (open && !everOpened) setEverOpened(true);
  return (
    <div className="sshc-fold" data-open={open} inert={!open}>
      <div className="min-h-0 overflow-hidden">{everOpened ? children : null}</div>
    </div>
  );
}
