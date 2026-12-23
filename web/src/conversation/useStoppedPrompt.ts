import { useRef } from "react";
import type { KeyBarKey } from "../keybar/keySequences";
import { claudeCodeInputHasDraft, claudeCodeInputText } from "./claudeCodeInputDraft";
import { isReturnedPrompt, type SentPrompt } from "./returnedPrompt";
import type { TerminalScreen } from "./terminalScreen";

// inputRedrawLimitMs は、キーを送ってから、Claude Code が入力欄を描き直すのを待つ上限である。描き直しは数十ミリ秒で
// 来る。返事を始めたあとに止めると、文は戻らず、入力欄は空のまま変わらない。
const inputRedrawLimitMs = 2000;
// clearLineKey は、Claude Code の入力欄の、カーソルのある行をカーソルまで消すキー（Ctrl+U）である。空の入力欄では何も
// しない。
const clearLineKey = "\x15";

// useStoppedPrompt は、作業を止め、Claude Code が自分の入力欄へ戻した文を、チャットの入力欄へ移す。
//
// Claude Code は、返事を始める前に止めると、送った文を入力欄へ戻す（2.1.357 で確認）。戻ったままにすると、チャット
// からは見えず、書き直した文を送ろうとしても、打ちかけの文があるので送れない。
export function useStoppedPrompt({ screen, field, sendInput, sendKey }: {
  screen: Pick<TerminalScreen, "redrawn" | "shownCells">;
  // field は、チャットの入力欄である。restore は、戻った文と画像を入れる。
  field: { empty: boolean; restore: (prompt: SentPrompt) => void };
  sendInput: (text: string) => void;
  sendKey: (key: KeyBarKey) => void;
}) {
  const lastSent = useRef<SentPrompt | null>(null);
  const liveField = useRef(field);
  liveField.current = field;

  const inputText = () => claudeCodeInputText(screen.shownCells());
  const hasDraft = () => claudeCodeInputHasDraft(screen.shownCells());

  // clearInput は、入力欄を終わりの行から1行ずつ消す。画像の印も残さない。消えなければやめる。
  async function clearInput() {
    let input = inputText();
    while (input !== null && (input.text.trim() !== "" || input.rowsAbove > 0)) {
      const before = input;
      // 同じ文の行が続くと、見えている字は変わらず、隠れた行の数だけが減る。
      const redrawn = screen.redrawn(inputRedrawLimitMs, () => {
        input = inputText();
        return input !== null && (input.text !== before.text || input.rowsAbove !== before.rowsAbove);
      });
      sendInput(clearLineKey);
      if (!(await redrawn)) return;
    }
  }

  // stop は、作業を止める。promptOnRecord は、会話の記録の最後の発言である。ターミナルで打って送った文が戻ったときに使う。
  async function stop(promptOnRecord: SentPrompt | null) {
    const sent = lastSent.current;
    // 止める前からある文は、ユーザーがターミナルで打ちかけたものである。
    const draftBefore = hasDraft();
    const returned = screen.redrawn(inputRedrawLimitMs, hasDraft);
    sendKey({ key: "Escape" });
    if (draftBefore || !(await returned)) return;
    // 待っているあいだにチャットから次の文を送っていたら、入力欄にあるのはその文である。
    if (lastSent.current !== sent) return;
    const input = inputText();
    const prompt = [sent, promptOnRecord].find((candidate) => candidate !== null && input !== null && isReturnedPrompt(input, candidate));
    // チャットの入力欄に書きかけの文があれば、上書きしない。
    if (prompt == null || !liveField.current.empty) return;
    liveField.current.restore(prompt);
    await clearInput();
  }

  return {
    stop,
    // remember は、チャットから送った文と画像を覚える。
    remember: (prompt: SentPrompt) => { lastSent.current = prompt; },
  };
}
