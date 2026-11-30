import type { IDisposable, Terminal } from "@xterm/xterm";

// xterm.js の内部のうち、ここが読むところ。xterm.js の API には無い。
type InternalTerminal = { _core?: { coreService?: { onUserInput?: (listener: () => void) => IDisposable } } };

// forwardTerminalData は、xterm.js が onData に出すものを forward へ渡す。流し直している履歴の中の問い合わせ（DA1、
// カーソルの位置、kitty の画像の確認）に xterm.js が新しい問い合わせのように返す答えは捨てる。聞いたプログラムは
// とうに答えを受け取っていて、この答えは打った文字としてシェルに入る。
//
// 流し直しのあいだにユーザーが打ったものは送る。捨てると、ターミナルを開いた直後や遅いマシンで、打ち始めの字が
// 消える。onData は、ユーザーの入力（キー、IME、スマホの入力欄）と xterm.js の答えを区別しない。区別を持つのは
// xterm.js の内部（6.1.0-beta.336 の CoreService.triggerDataEvent の wasUserInput）だけで、ユーザーの入力のときは
// onData の直前に onUserInput を出す。xterm.js が onUserInput を無くすと、forwardTerminalData.test.ts が落ちる。
export function forwardTerminalData(view: Terminal, { replaying, forward }: { replaying: () => boolean; forward: (data: string) => void }): IDisposable {
  let typed = false;
  const userInput = (view as unknown as InternalTerminal)._core?.coreService?.onUserInput?.(() => {
    typed = true;
  });
  const data = view.onData((text) => {
    const fromUser = typed;
    typed = false;
    if (!fromUser && replaying()) return;
    forward(text);
  });
  return {
    dispose: () => {
      userInput?.dispose();
      data.dispose();
    },
  };
}
