import { useContext, useEffect, useRef } from "react";
import { UndoneDeletionsContext } from "./deletionUndoContext";

// useDeletionUndone は、削除を取り消すたびに、出している画面の読み直し（readAgain）を呼ぶ。知らせの［取り消す］は
// どの画面からでも押せるので、削除した画面ではなく、押したときに出ている画面が読み直す。
export function useDeletionUndone(readAgain: () => void | Promise<void>): void {
  const undoneDeletions = useContext(UndoneDeletionsContext);
  const answered = useRef(undoneDeletions);
  useEffect(() => {
    if (answered.current === undoneDeletions) return;
    answered.current = undoneDeletions;
    void readAgain();
  }, [undoneDeletions, readAgain]);
}
