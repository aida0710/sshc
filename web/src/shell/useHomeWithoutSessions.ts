import { useEffect } from "react";
import type { TerminalSessionsState } from "../terminal/sessions";

type Options = {
  // terminalFace is whether the terminal is the section shown.
  terminalFace: boolean;
  // hasSessionToShow は、ターミナルに出しているか、これから出すセッションがあるか。Home から開いたセッションは、一覧を
  // 読み直すより先に出すので、一覧がまだ空でも true になる。非表示のワークスペースのセッションは、選ばれるまで数えない。
  // 数えると、出すものの無いターミナルが残る。
  hasSessionToShow: boolean;
  terminalSessions: Pick<TerminalSessionsState, "loaded" | "opening" | "remoteRefusal">;
  // showHome puts Home in the terminal's place in the history, so Back does not come to the empty terminal again.
  showHome: () => void;
};

// useHomeWithoutSessions は、使っているエンジンに出せるセッションが無いあいだ、ターミナルの代わりに Home を出す。最後の
// セッションを閉じたとき、何も開いていないスマホで Terminal のタブを選んだとき、セッションの無いエンジンに切り替えたとき
// である。ターミナルにほかに伝えることがあるあいだ（エンジンがまだ答えていない、セッションを開いている途中、リモート
// セッションが断られた）は、ターミナルのままにする。
export function useHomeWithoutSessions({ terminalFace, hasSessionToShow, terminalSessions, showHome }: Options): void {
  const { loaded, opening, remoteRefusal } = terminalSessions;
  const nothingToShow = terminalFace && !hasSessionToShow && loaded && !opening && remoteRefusal === null;
  useEffect(() => {
    if (nothingToShow) showHome();
  }, [nothingToShow, showHome]);
}
