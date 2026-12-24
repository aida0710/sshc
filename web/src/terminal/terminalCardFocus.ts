import type { NoticeFocus } from "../ui/NoticeFrame";
import { isTextEntry } from "../ui/softKeyboard";
import { isDismissibleLayerOpen } from "../ui/useDismissibleLayer";
import type { TerminalNotice } from "./terminalNotice";
import type { TypingPlace } from "./useTypingPlace";

// TerminalCardKind は、ターミナルに重ねるカードの種類である。変わったホスト鍵を確かめるカード（HostKeyChangeCard）は、
// 終わったセッションの知らせの場所に出るので、TerminalNotice には無い。
type TerminalCardKind = TerminalNotice["kind"] | "host-key-change";

type CardSurroundings = {
  // active は、ユーザーが作業しているペインかである。
  active: boolean;
  // openedByPerson は、カードがスマホの［お知らせ］のボタンの奥にあり、ユーザーが開いて出したかである。
  openedByPerson: boolean;
  typingPlace: Pick<TypingPlace, "focus" | "focusLastUsed">;
};

// terminalCardFocus は、カードが出たときにフォーカスを取るかと、フォーカスを持ったまま消えるときの戻し先を、カードの
// 種類ごとに決める。種類ごとの違いは、ここにだけ書く。
export function terminalCardFocus(kind: TerminalCardKind, { active, openedByPerson, typingPlace }: CardSurroundings): NoticeFocus {
  switch (kind) {
    // 答えるまで接続が先へ進まないので取る。広い画面では、作業しているペインだけが取り、ダイアログやメニューの下からは
    // 取らない。
    case "host-key":
    case "host-key-change":
      return { take: () => openedByPerson || (active && !isDismissibleLayerOpen()), giveBack: typingPlace.focus };
    // 新しいシェルが、打ち込めるようにそこにあるので、自分から出たときは取らない。
    case "resume-program":
      return { take: () => openedByPerson, giveBack: typingPlace.focus };
    // 答えなくても作業を続けられるので、打っている場所からは取らない（ユーザーが決めた、2026-12-24）。取ると、続けて
    // 打った文字がどこにも届かず、日本語入力の変換も切れる。自分から出たときは取らず、ユーザーが開いた知らせの中では、
    // どの欄にも打っていなければ取る。［お知らせ］のボタンを押した直後と、タッチの画面で、前の問いに答えて次の問いに
    // 替わったときである。
    case "password-save":
    case "notification-permission":
      return { take: () => openedByPerson && !isTextEntry(document.activeElement), giveBack: typingPlace.focusLastUsed };
  }
}
