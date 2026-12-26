import type { IDisposable, Terminal } from "@xterm/xterm";

// xterm.js の中のうち、ここで読み書きするものである。xterm.js の API には無い。
type InternalTerminal = {
  _core?: {
    buffers?: { active?: { readonly scrollTop: number; readonly scrollBottom: number } };
    optionsService?: { rawOptions?: { scrollOnEraseInDisplay?: boolean } };
  };
};

const eraseWholeScreen = 2;

// scrollOnEraseInDisplay を入れると、xterm.js（6.1.0-beta.336）は、画面を消す CSI 2 J を、文字のある行の数だけ
// 画面をスクロールさせて済ませる。プロンプトの Ctrl+L で消した出力をスクロールバックに残すための設定だが、次の
// 2つでは、消えるはずの字が残るか、残るはずの字が消える。
//
// - スクロールする範囲（DECSTBM）が狭いと、範囲の外の行が残る。CSI 2 J は、範囲に関係なく画面のすべてを消す。
// - CSI ? 2 J は、保護した字（DECSCA）を元の位置に残す消去だが、保護した字も画面の外へ出る。
//
// attachEraseInPlace は、この2つのときだけ設定を切り、xterm.js にその場で消させる。このとき消した行は、
// スクロールバックに残らない。設定は view.options でなく rawOptions に書く。view.options は、値が変わるたびに
// レンダラーに描画の準備をやり直させる。
export function attachEraseInPlace(view: Terminal): IDisposable {
  const core = (view as unknown as InternalTerminal)._core;
  const scrollsWholeScreen = () => {
    const buffer = core?.buffers?.active;
    return buffer === undefined || (buffer.scrollTop === 0 && buffer.scrollBottom === view.rows - 1);
  };
  const scrollOnErase = (scroll: boolean) => {
    const options = core?.optionsService?.rawOptions;
    if (options !== undefined) options.scrollOnEraseInDisplay = scroll;
  };
  // どちらも false を返し、消すのは xterm.js に任せる。設定は消すたびに決め直すので、戻さなくてよい。
  const registrations = [
    view.parser.registerCsiHandler({ final: "J" }, (params) => {
      if (params[0] === eraseWholeScreen) scrollOnErase(scrollsWholeScreen());
      return false;
    }),
    view.parser.registerCsiHandler({ prefix: "?", final: "J" }, (params) => {
      if (params[0] === eraseWholeScreen) scrollOnErase(false);
      return false;
    }),
  ];
  return {
    dispose() {
      for (const registration of registrations) registration.dispose();
    },
  };
}
