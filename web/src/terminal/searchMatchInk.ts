import type { SearchAddon } from "@xterm/addon-search";
import type { ITerminalAddon, Terminal } from "@xterm/xterm";
import { readableInkOn } from "../theme/accentColor";

// searchWithReadableInk は、検索のアドオン search を、一致した字を読める色で描く形にする。アドオンが付けられるのは地の色
// だけで、字の色の指定が無い。黄色い地にターミナルの字の色のままで描くと、ダークの配色ではほとんど読めない。
export function searchWithReadableInk(search: SearchAddon): ITerminalAddon {
  return {
    activate: (view) => search.activate(inkingMatches(view)),
    dispose: () => search.dispose(),
  };
}

// inkingMatches は、装飾を付けるときに、その地の上で読める字の色を足す view である。ほかは view と同じものを使う。
function inkingMatches(view: Terminal): Terminal {
  const registerDecoration: Terminal["registerDecoration"] = (options) => view.registerDecoration(
    options.backgroundColor === undefined ? options : { ...options, foregroundColor: readableInkOn(options.backgroundColor) },
  );
  return Object.create(view, { registerDecoration: { value: registerDecoration } }) as Terminal;
}
