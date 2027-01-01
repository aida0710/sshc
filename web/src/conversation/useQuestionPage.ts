import { useEffect, useRef, useState } from "react";
import type { KeyBarKey } from "../keybar/keySequences";
import { claudeCodeChosenOption } from "./claudeCodeChosenOption";
import { claudeCodeQuestionPage, type ClaudeCodeQuestionPage } from "./claudeCodeQuestionPage";
import { moveChosenOption } from "./moveChosenOption";
import type { TerminalScreen } from "./terminalScreen";

// pageRedrawLimitMs は、キーを送ってから、Claude Code が問いのページを描き直すまで待つ上限である。描き直しは数十ミリ秒で
// 来る。
const pageRedrawLimitMs = 3000;

type QuestionScreen = Pick<TerminalScreen, "redrawn" | "watchRedraws" | "shownText" | "columns">;

// QuestionPageControl は、ターミナルに出ている、いくつもの問いの1ページと、その操作である。
export type QuestionPageControl = {
  // page は、いま出ているページである。読めないときは null。
  page: ClaudeCodeQuestionPage | null;
  // waiting は、送ったキーで画面が変わるのを待っているかである。そのあいだは、次の操作を受けない。
  waiting: boolean;
  // choose は、index 番目（0 から）の選択肢を選ぶ。1つだけ選ぶ問いでは次の問いへ進み、いくつも選べる問いでは、選ぶ・
  // 外すを切り替える。
  choose: (index: number) => void;
  next: () => void;
  back: () => void;
  // submit は、最後のページで、答えを送る。
  submit: () => void;
};

// useQuestionPage は、Claude Code がいくつもの問いを出しているあいだ、画面のページを写し、操作をキーにして送る。asking は、
// 問いを出していると報告しているかである。screen は、描画のたびに作り直さないものを渡す。
//
// キーは、押したときに画面がカードと同じページのままのときだけ送る。番号のキーは、ページが替わったあとでは違う問いへの
// 答えになり、問いが閉じたあとでは入力欄への入力になるためである。
export function useQuestionPage({ screen, asking, sendInput, sendKey }: {
  screen: QuestionScreen;
  asking: boolean;
  sendInput: (text: string) => void;
  sendKey: (key: KeyBarKey) => void;
}): QuestionPageControl {
  const [page, setPage] = useState<ClaudeCodeQuestionPage | null>(null);
  const [waiting, setWaiting] = useState(false);
  // sending は、描画を待たずに、続けて押された操作を断つのに使う。
  const sending = useRef(false);

  useEffect(() => {
    if (!asking) {
      setPage(null);
      return;
    }
    const readAgain = () => {
      const read = readPage(screen);
      setPage((shown) => samePage(shown, read) ? shown : read);
    };
    readAgain();
    return screen.watchRedraws(readAgain);
  }, [asking, screen]);

  // press は、画面がカードと同じページのままなら、send でキーを送る。ready は、その前に画面をキーの届く形にし、できたかを返す。
  async function press(send: () => void, ready: () => Promise<boolean> = () => Promise.resolve(true)) {
    if (sending.current || page === null) return;
    const before = readPage(screen);
    if (!samePage(before, page)) {
      setPage(before);
      return;
    }
    sending.current = true;
    setWaiting(true);
    if (await ready()) {
      const changed = screen.redrawn(pageRedrawLimitMs, () => !samePage(readPage(screen), before));
      send();
      await changed;
    }
    sending.current = false;
    setWaiting(false);
  }

  // leaveOwnAnswer は、❯ が自分で書く欄にあれば、index 番目（0 から）の選択肢へ移す。その欄にあるあいだは、番号のキーが文字と
  // して入る（2.1.358 で確認）。
  async function leaveOwnAnswer(index: number): Promise<boolean> {
    const ownAnswerNumber = page?.kind === "question" ? page.options.length + 1 : undefined;
    if (claudeCodeChosenOption(screen.shownText())?.number !== ownAnswerNumber) return true;
    return moveChosenOption({ screen, sendKey }, index + 1);
  }

  return {
    page,
    waiting,
    choose: (index) => void press(() => sendInput(String(index + 1)), () => leaveOwnAnswer(index)),
    next: () => void press(() => sendKey({ key: "ArrowRight" })),
    back: () => void press(() => sendKey({ key: "ArrowLeft" })),
    submit: () => void press(() => sendInput("1")),
  };
}

function readPage(screen: QuestionScreen): ClaudeCodeQuestionPage | null {
  return claudeCodeQuestionPage(screen.shownText(), screen.columns());
}

function samePage(left: ClaudeCodeQuestionPage | null, right: ClaudeCodeQuestionPage | null): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
