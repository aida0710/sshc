import { useEffect } from "react";
import { subscribeToAndroidBackClosers } from "../ui/androidBackClosers";
import { isAndroidBackStopOpen } from "../ui/useAndroidBackStop";
import { isDismissibleLayerOpen } from "../ui/useDismissibleLayer";
import { hasTextSelection } from "../ui/textSelection";

// somethingForBackToClose tells whether Android's Back would close something on the page before going anywhere:
// a layer (a dialog, a menu, the navigation), an open part of a page, or selected text (useShellLayers).
export function somethingForBackToClose(): boolean {
  return isDismissibleLayerOpen() || isAndroidBackStopOpen() || hasTextSelection();
}

// useBackOwnership は、「戻る」をページが受け取るかを Android のアプリに伝える（NativeBridge.setBackTakenByPage）。
// 「戻る」でアプリを離れる所（backLeavesApp）で、開いているものも無ければ、Android に任せる。任せると、Android は
// ほかのアプリの最初の画面と同じく、指に合わせてホーム画面へ戻る動きを出す。それ以外はページが受け取り、開いて
// いるものを閉じるか、前のページへ戻る。
export function useBackOwnership(backLeavesApp: boolean, target: Window = window) {
  useEffect(() => {
    const bridge = target.sshcAndroid;
    if (bridge === undefined) return;
    let reported: boolean | null = null;
    const report = () => {
      const taken = !backLeavesApp || somethingForBackToClose();
      if (taken === reported) return;
      reported = taken;
      bridge.setBackTakenByPage(taken);
    };
    report();
    return subscribeToAndroidBackClosers(report);
  }, [backLeavesApp, target]);
}
