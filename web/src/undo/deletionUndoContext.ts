import { createContext } from "react";
import type { UndoableDeletion } from "./undoableDeletion";

// OfferUndo は、削除したことを［取り消す］の付いた知らせで出す。message は何を消したかの文である。
export type OfferUndo = (message: string, deletion: UndoableDeletion) => void;

// DeletionUndoContext は、削除の知らせを出す関数（OfferUndo）を渡す。App が useDeletionUndo の offerUndo を置く。
// 置かれていない（部品だけを描く単体テスト）ときは null で、削除は短い知らせで伝える。
export const DeletionUndoContext = createContext<OfferUndo | null>(null);

// UndoneDeletionsContext は、この画面を開いてから取り消した削除の数を渡す。増えたら、画面は読み直す（useDeletionUndone）。
export const UndoneDeletionsContext = createContext(0);
