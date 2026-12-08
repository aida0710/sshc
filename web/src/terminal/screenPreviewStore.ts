import type { ScreenPreview } from "./screenPreview";

// ScreenPreviewStore は、セッションの全体表示が出す縮小画面の置き場である。キーは activityRowKey（エンジンと
// セッションの id）。
//
// 組み立てたターミナル（TerminalView）は、画面を読む関数を登録する。全体表示を開くと、その関数で今の画面を読む。
// ターミナルを片付けるとき（バックグラウンドで保持する数を超えた、セッションを閉じた）は、最後の画面を1つだけ写して残す。
// ターミナルを組み立てたことの無いセッションには、写しが無い。
//
// 置き場はターミナルの画面（TerminalScreen）と同じだけ生きる。ロックやサインアウトで画面ごと片付くと、写しも
// 一緒に消える。
export type ScreenPreviewStore = {
  // register は、key のターミナルの画面を読む関数を登録する。返す関数は登録を外し、そのときの画面を残す。
  register: (key: string, read: () => ScreenPreview) => () => void;
  // read は、key の今の画面を返す。ターミナルが無ければ残した写し、それも無ければ null。
  read: (key: string) => ScreenPreview | null;
  // keepOnly は、keys に無いセッションの写しを捨てる。閉じたセッションの画面を持ち続けないため。
  keepOnly: (keys: ReadonlySet<string>) => void;
};

export function createScreenPreviewStore(): ScreenPreviewStore {
  const readers = new Map<string, () => ScreenPreview>();
  const kept = new Map<string, ScreenPreview>();
  return {
    register: (key, read) => {
      readers.set(key, read);
      kept.delete(key);
      return () => {
        // 同じセッションのターミナルを組み立て直したときは、新しい登録を外さない。
        if (readers.get(key) !== read) return;
        readers.delete(key);
        kept.set(key, read());
      };
    },
    read: (key) => {
      const read = readers.get(key);
      return read === undefined ? kept.get(key) ?? null : read();
    },
    keepOnly: (keys) => {
      for (const key of kept.keys()) {
        if (!keys.has(key)) kept.delete(key);
      }
    },
  };
}
