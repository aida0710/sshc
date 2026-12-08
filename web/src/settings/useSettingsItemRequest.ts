import { useCallback, useEffect, useRef, useState } from "react";
import type { BrowserLocation } from "../routing/useSectionRoute";
import type { SettingsItem } from "./settingsItems";
import { settingsItemIdOf, settingsItemPath } from "./settingsRoute";

// SettingsItemRequest は、設定の1項目を開いてほしいという1回の求め。serial は求めるたびに増え、同じ項目を2回続けて
// 開いたときも、2回目を別の求めとして行に届ける。
export type SettingsItemRequest = { id: string; serial: number };

// useSettingsItemRequest は、設定の項目を開く求めを作る。URL が項目を指したとき（貼ったリンク、戻る・進む）と、
// 検索の結果から開いたときに求める。navigateLocation は、今と同じ URL へは移らず何もしないので、同じ項目を検索から
// 開き直したときは、ここで求め直す。
export function useSettingsItemRequest({ location, navigateLocation }: {
  location: BrowserLocation;
  navigateLocation: (url: string) => boolean;
}): { request: SettingsItemRequest | null; openSettingsItem: (item: SettingsItem) => void } {
  const [request, setRequest] = useState<SettingsItemRequest | null>(null);
  const serial = useRef(0);

  const ask = useCallback((id: string | null) => {
    if (id === null) {
      setRequest(null);
      return;
    }
    serial.current += 1;
    setRequest({ id, serial: serial.current });
  }, []);

  // location は、画面の場所が変わるたびに作り直される。同じ URL のままの描き直しでは求めない。
  useEffect(() => ask(settingsItemIdOf(location)), [ask, location]);

  const openSettingsItem = useCallback((item: SettingsItem) => {
    const path = settingsItemPath(item.page, item.id);
    if (`${window.location.pathname}${window.location.search}` === path) ask(item.id);
    else navigateLocation(path);
  }, [ask, navigateLocation]);

  return { request, openSettingsItem };
}
