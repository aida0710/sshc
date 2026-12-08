import { useState } from "react";
import { Icon } from "../ui/icons";
import { programLook } from "./programLooks";

// ProgramMark は、セッションの名前の前に置く、前面のプログラムの印である。補助の字の色の単色で描き、OS のアイコンと
// そろえる（docs/design.md の「見た目の境界」）。名前と同じことを言うので、読み上げからは隠す。
//
// プログラムが替わったとき（シェルから vim へ）だけ、新しい印を小さい所から浮かべる（index.css の
// .sshc-program-mark）。一覧を開いたときに全部の行で動くと、何も起きていないのに動いて見える。
export function ProgramMark({ program }: { program: string }) {
  const [first] = useState(program);
  const [changed, setChanged] = useState(false);
  if (!changed && program !== first) setChanged(true);
  const { mark } = programLook(program);
  return (
    <span key={program} aria-hidden="true" data-program={program} {...(changed ? { "data-changed": "" } : {})}
      className="sshc-program-mark grid size-3.5 shrink-0 place-items-center text-ink-muted">
      {"logo" in mark ? (
        <span className="size-full bg-current [mask-position:center] [mask-repeat:no-repeat] [mask-size:contain]" style={{ maskImage: `url("${mark.logo}")` }} />
      ) : "letter" in mark ? (
        // 字の地は、字と同じ色の角を落とした升である。字はその上で地の色に抜く。
        <span className="grid size-full place-items-center rounded-[3px] bg-current text-3xs font-bold leading-none tracking-tighter">
          <span className="text-canvas">{mark.letter}</span>
        </span>
      ) : <Icon name={mark.icon} className="size-full" />}
    </span>
  );
}
