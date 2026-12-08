import type { IBufferRange, Terminal } from "@xterm/xterm";
import { modifierOpensLink, type TerminalLinkMatch } from "./links";
import { findBufferLinks } from "./bufferLinks";

// バッファの中の URL とパスを、マウスで押せるようにする。修飾キーを押したままのクリックは URL を open に渡し、
// ただのクリックは、ポップオーバーを開けるよう呼ぶ側に渡す。指したリンクに xterm は線を引かない。point がその範囲を
// 渡し、呼ぶ側がタッチのターミナルと同じ線を引く（linkUnderlines.ts）。
export function attachLinkProvider(view: Terminal, {
  open,
  select,
  point,
  allowWindowsPaths = () => false,
}: {
  allowWindowsPaths?: () => boolean;
  // open は、修飾キーを押したままのクリックで、URL をすぐ開く。開き方（転送するか）は呼ぶ側が決める。
  open: (link: TerminalLinkMatch, event: MouseEvent) => void;
  select: (link: TerminalLinkMatch, event: MouseEvent) => void;
  // point follows the pointer onto a link (its range) and off it (null).
  point: (range: IBufferRange | null) => void;
}): { dispose(): void } {
  return view.registerLinkProvider({
    provideLinks: (bufferLineNumber, callback) => {
      const matches = findBufferLinks(view.buffer.active, bufferLineNumber, allowWindowsPaths());
      callback(matches.length === 0 ? undefined : matches.map(({ match, range }) => ({
        text: match.text,
        range,
        decorations: { pointerCursor: true, underline: false },
        hover: () => point(range),
        leave: () => point(null),
        activate: (event: MouseEvent) => {
          if (match.kind === "url" && modifierOpensLink(event)) {
            open(match, event);
            return;
          }
          select(match, event);
        },
      })));
    },
  });
}
