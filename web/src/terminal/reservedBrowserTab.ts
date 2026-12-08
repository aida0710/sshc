import { runsInAndroidApp } from "../android/native";
import { isSafeHttpURL } from "./links";
import { openTerminalURL } from "./TerminalLinkPopover";

// ReservedBrowserTab は、押した瞬間に開けておく、行き先がまだ決まっていないブラウザのタブである。
export type ReservedBrowserTab = {
  // open は、決まった行き先をタブで開く。
  open: (url: string) => void;
  // cancel は、行き先が決まらなかったタブを閉じる。
  cancel: () => void;
};

// reserveBrowserTab は、転送ができてから開くリンクのために、押したその場でタブを開けておく。ブラウザは、押す操作から
// 時間の経ったタブの開き方（転送を待ったあと）を、ポップアップとして止めることがある。開けておけなかったとき
// （止められた、テストの差し替え）と Android のアプリ（外のブラウザへ渡すのはアプリで、押す操作と結び付かない）
// では、行き先が決まってから開く。
export function reserveBrowserTab(): ReservedBrowserTab {
  const tab = runsInAndroidApp() ? null : window.open("about:blank", "_blank");
  if (tab === null) {
    return { open: (url) => void openTerminalURL(url), cancel: () => undefined };
  }
  // 開いた先のページから、このページを操作させない。
  tab.opener = null;
  return {
    open: (url) => {
      if (isSafeHttpURL(url)) tab.location.replace(url);
      else tab.close();
    },
    cancel: () => tab.close(),
  };
}
