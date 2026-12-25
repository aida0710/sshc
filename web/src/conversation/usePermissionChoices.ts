import { useEffect, useRef, useState } from "react";
import { claudeCodePermissionPrompt, type ClaudeCodePermissionPrompt, type PermissionScreenSubject } from "./claudeCodePermissionScreen";
import type { TerminalScreen } from "./terminalScreen";

// permissionAnswerLimitMs は、番号を送ってから、Claude Code が確認を閉じて描き直すのを待つ上限である。描き直しは
// 数十ミリ秒で来る。
const permissionAnswerLimitMs = 3000;

// optionsDrawLimitMs は、許可の確認の報告が届き、画面が描かれてから、選択肢を読めないと決めるまで待つ上限である。
// Claude Code は確認を描く前に報告を送り、選択肢を描き終えるまでに 0.5 秒ほどかかる（2.1.357 で確認）。
const optionsDrawLimitMs = 2000;

// PermissionOptions は、画面から読んだ選択肢の文である。reading は、まだ読めていないこと（描かれている途中）を、
// unreadable は、画面が描かれても読めないこと（選択肢が画面に収まっていないなど）を表す。
export type PermissionOptions = readonly string[] | "reading" | "unreadable";

type PermissionScreen = Pick<TerminalScreen, "redrawn" | "watchRedraws" | "shownText" | "columns">;

// PermissionChoices は、ターミナルの Claude Code の許可の確認の、選択肢とその選び方である。
export type PermissionChoices = {
  options: PermissionOptions;
  // subject は、選択肢と一緒に画面に出ている、何を許可するのかを書いた所である。読めていなければ null。
  subject: PermissionScreenSubject | null;
  // choosing は、選んだ番号を送り、確認が閉じるのを待っている最中かである。そのあいだは選び直させない。
  // 番号のキーは、確認が閉じたあとに届くと、次の確認か入力欄への入力になる。
  choosing: boolean;
  choose: (index: number) => void;
};

// usePermissionChoices は、Claude Code が許可の確認を出しているあいだ、画面から選択肢を読み、選んだものの番号のキーを
// 送る。番号のキーは、その選択肢で答える（2.1.337 で確かめた）。screen は、描画のたびに作り直さないものを渡す。
export function usePermissionChoices({ screen, askedVersion, sendInput, onStillOpen }: {
  screen: PermissionScreen;
  // askedVersion は、Claude Code が許可の確認を出していると報告した、状態の記録の番号である。出していなければ null。
  // 確認が続けて出ると番号だけが変わるので、変わるたびに選択肢を読み直す。
  askedVersion: number | null;
  sendInput: (text: string) => void;
  // onStillOpen は、番号を送っても確認が閉じなかったときに呼ぶ。続き（文で答える選択肢など）はターミナルで答えてもらう。
  onStillOpen: () => void;
}): PermissionChoices {
  const [options, setOptions] = useState<PermissionOptions>("reading");
  const [subject, setSubject] = useState<PermissionScreenSubject | null>(null);
  const [choosing, setChoosing] = useState(false);
  // askedRound は、askedVersion が変わるたびに進む。番号を送ったあとに次の確認の報告が来たら、送った確認には答えが
  // 届いている。次の確認が同じ描き直しで前の確認を置き換えると、画面からは閉じたことが見えないので、これで見分ける。
  const askedRound = useRef(0);

  useEffect(() => {
    if (askedVersion === null) return;
    // 状態の報告と、確認の画面の描画のどちらが先に届くかは決まっていない。続けて出た確認が、状態の番号を変えずに
    // 描き直されることもある。確認を出しているあいだは描くたびに読み、別の選択肢が描かれたら出し直す。選択肢が
    // 読めなくなった描き直し（答えて閉じる途中）では、カードを替えない。
    let limit: ReturnType<typeof setTimeout> | undefined;
    const readAgain = () => {
      const read = readPrompt(screen);
      if (read !== null) {
        setOptions((current) => sameOptions(read.options, current) ? current : read.options);
        setSubject((current) => sameSubject(read.subject, current) ? current : read.subject);
        return;
      }
      // 開き直した直後は、まだ何も描かれていない。描かれるまでは、読めないと決めるまでの時間を数えない。
      if (limit !== undefined || screen.shownText().trim() === "") return;
      limit = setTimeout(() => setOptions((current) => current === "reading" ? "unreadable" : current), optionsDrawLimitMs);
    };
    readAgain();
    const stopWatching = screen.watchRedraws(readAgain);
    return () => {
      stopWatching();
      clearTimeout(limit);
      askedRound.current += 1;
      setOptions("reading");
      setSubject(null);
      setChoosing(false);
    };
  }, [askedVersion, screen]);

  async function choose(index: number) {
    if (choosing || typeof options === "string") return;
    // 番号のキーは、押したときに画面に出ている確認に答える。カードの選択肢を読んだあとで確認が替わっていれば、
    // 同じ番号が別の答えになるので送らず、いまの選択肢を出し直す。選択肢が同じでも、許可するものが替わっていれば送らない。
    // 読めなければ［許可］［拒否］に戻す。
    const onScreen = readPrompt(screen);
    if (onScreen === null || !sameOptions(onScreen.options, options) || !sameSubject(onScreen.subject, subject)) {
      setOptions(onScreen?.options ?? "unreadable");
      setSubject(onScreen?.subject ?? null);
      return;
    }
    setChoosing(true);
    const round = askedRound.current;
    const answered = () => askedRound.current !== round || readPrompt(screen) === null;
    // 文で答える選択肢（計画の「Tell Claude what to change」）は、番号を受け取ると、確認を閉じずに印をその選択肢へ移し、
    // 文を待つ（2.1.357 で確認）。ほかの選択肢では、印が移った画面は出ずに確認が閉じる。
    const waitsForText = () => onScreen.selected !== index && readPrompt(screen)?.selected === index;
    const closed = screen.redrawn(permissionAnswerLimitMs, () => answered() || waitsForText());
    sendInput(String(index + 1));
    await closed;
    if (askedRound.current !== round) return;
    setChoosing(false);
    if (!answered()) onStillOpen();
  }

  return { options: askedVersion === null ? "reading" : options, subject: askedVersion === null ? null : subject, choosing, choose: (index) => void choose(index) };
}

function sameSubject(left: PermissionScreenSubject, right: PermissionScreenSubject | null): boolean {
  return right !== null && left.text === right.text && left.cut === right.cut;
}

function readPrompt(screen: PermissionScreen): ClaudeCodePermissionPrompt | null {
  return claudeCodePermissionPrompt(screen.shownText(), screen.columns());
}

function sameOptions(left: readonly string[], right: PermissionOptions): boolean {
  return typeof right !== "string" && left.length === right.length && left.every((label, index) => label === right[index]);
}
