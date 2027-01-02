import { useCallback, useState } from "react";
import { continueAfterDiscard } from "./continueAfterDiscard";
import type { BrowserLocation, NavigateLocationOptions, NavigationBlocker } from "./useSectionRoute";
import { useUnsavedDraftGuard } from "./useUnsavedDraftGuard";

// PendingAction は、下書きを捨ててよいかの返事を待っている操作である。
type PendingAction = { run: () => void; staysOnScreen: boolean };

// useDraftDiscardConfirmation は、未保存の下書きを捨てる操作（画面の移動、別の項目を
// 開くなど）の前に確かめる。呼び手は confirming のあいだ DiscardDraftDialog を出し、
// confirmDiscard と keepEditing をそのボタンに渡す。
//
// discard は下書きを保存済みの内容に戻す。先に戻してから操作を進めるので、同じ画面の
// 中の移動でも、移動先で再び確かめない。操作で部品ごと消える下書きなら渡さなくてよい。
//
// navigationKeepsDraft は、下書きを残したまま進めてよい移動先で true を返す。移動先が
// 同じ画面で、画面が自分で確かめるときに使う。描画ごとに作り直さない関数を渡す
// （useUnsavedDraftGuard の blocker と同じ理由）。heldOnLock は useUnsavedDraftGuard に渡す。
//
// confirmBefore の staysOnScreen は、下書きの一部だけを捨てて画面に残る操作（2つあるフォームの片方を閉じるなど）で
// true にする。残った下書きのために、画面を離れる前の確認を続ける。画面を移る操作では渡さない。ブラウザの［戻る］は
// 移動を後からやり直すので、確認を続けるとやり直した移動も止まる。
export function useDraftDiscardConfirmation({
  dirty,
  heldOnLock,
  discard,
  navigationKeepsDraft,
  onNavigationBlockerChange,
  onNavigateLocation,
}: {
  dirty: boolean;
  heldOnLock?: boolean | undefined;
  discard?: (() => void) | undefined;
  navigationKeepsDraft?: ((next: BrowserLocation) => boolean) | undefined;
  onNavigationBlockerChange?: ((blocker: NavigationBlocker | null) => void) | undefined;
  onNavigateLocation?: ((url: string, options?: NavigateLocationOptions) => void) | undefined;
}) {
  const [pending, setPending] = useState<PendingAction | null>(null);

  const leaveBlocker = useCallback<NavigationBlocker>((next) => {
    if (navigationKeepsDraft?.(next) === true) return true;
    setPending({ run: () => continueAfterDiscard(next, onNavigateLocation), staysOnScreen: false });
    return false;
  }, [navigationKeepsDraft, onNavigateLocation]);
  useUnsavedDraftGuard({ dirty, heldOnLock, blocker: leaveBlocker, onNavigationBlockerChange });

  // 下書きがあれば action の前に確かめ、無ければそのまま行う。
  const confirmBefore = useCallback((action: () => void, { staysOnScreen = false }: { staysOnScreen?: boolean } = {}) => {
    if (dirty) setPending({ run: action, staysOnScreen });
    else action();
  }, [dirty]);

  const confirmDiscard = useCallback(() => {
    setPending(null);
    discard?.();
    // 捨てた下書きが描き直しで消えるより先に画面が移るので、確かめ終えた blocker をここで外す。画面に残る操作では、
    // 下書きが残っていれば登録したままにし、残っていなければ useUnsavedDraftGuard が描き直しのあとに外す。
    if (pending?.staysOnScreen !== true) onNavigationBlockerChange?.(null);
    pending?.run();
  }, [discard, onNavigationBlockerChange, pending]);

  const keepEditing = useCallback(() => setPending(null), []);

  return { confirming: pending !== null, confirmBefore, confirmDiscard, keepEditing };
}
