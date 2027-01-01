import { useRef } from "react";
import { claudeCodeChosenOption } from "./claudeCodeChosenOption";
import { moveChosenOption, type QuestionTerminal } from "./moveChosenOption";
import { beginsWithShownWords } from "./screenWords";

// answerRedrawLimitMs は、Enter を送ってから、Claude Code が問いを閉じて描き直すまで待つ上限である。描き直しは数十ミリ秒で
// 来る。
const answerRedrawLimitMs = 3000;

// useOptionAnswer は、1つの問いから1つ選ぶ問いに、index 番目（0 から）の選択肢 label で答える関数を返す。
//
// ❯ を選択肢へ移してから、Enter で決める。番号のキーは使わない。自分で書く欄に ❯ があると、番号が文字として入る（2.1.358 で
// 確認）。Enter は、❯ の付いた行が label のときだけ送る。問いが替わったあとでは違う問いへの答えに、許可の確認が出たあとでは
// 許可になるためである。
export function useOptionAnswer({ screen, sendKey, askedVersion, onStuck }: QuestionTerminal & {
  // askedVersion は、Claude Code が問いを出していると報告した、状態の記録の番号である。出していなければ null。
  askedVersion: number | null;
  // onStuck は、選択肢で答えられなかったときに呼ぶ。ターミナルで答えてもらう。
  onStuck: () => void;
}): (index: number, label: string) => void {
  // answering は、描画を待たずに、続けて押された操作を断つのに使う。
  const answering = useRef(false);
  // answeredVersion は、最後に答えた問いの askedVersion である。答えた問いが画面から消えても、報告が届くまでカードは残る。
  // そのあいだに押されたものを、答えられなかったと知らせない。
  const answeredVersion = useRef<number | null>(null);

  async function answer(index: number, label: string) {
    const readChosen = () => claudeCodeChosenOption(screen.shownText());
    if (answering.current || (answeredVersion.current === askedVersion && readChosen() === null)) return;
    const isChosen = () => {
      const chosen = readChosen();
      return chosen?.number === index + 1 && beginsWithShownWords(label, chosen.shownLabel);
    };
    answering.current = true;
    if (await moveChosenOption({ screen, sendKey }, index + 1) && isChosen()) {
      answeredVersion.current = askedVersion;
      const closed = screen.redrawn(answerRedrawLimitMs, () => !isChosen());
      sendKey({ key: "Enter" });
      await closed;
    } else {
      onStuck();
    }
    answering.current = false;
  }

  return (index, label) => void answer(index, label);
}
