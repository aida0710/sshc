import { useSettingsDraft } from "./settingsDraftContext";
import type { GlobalSettings } from "./settingsStore";

// withoutEmpty drops the sections a change left empty, so the global settings hold only what was chosen.
function withoutEmpty(settings: GlobalSettings): GlobalSettings {
  return Object.fromEntries(Object.entries(settings).filter(([, value]) =>
    value !== undefined && value !== "" && !(typeof value === "object" && Object.keys(value).length === 0)));
}

export type ChangeGlobal = (field: string, next: (settings: GlobalSettings) => GlobalSettings) => void;

// useGlobalSettings は、どのマシン・どのプリセットでも同じ値の設定（全体の設定）の下書きと、その変え方である。欄は、
// その設定が効く画面のページ（Sessions、SFTP、General）に分けて置く。
export function useGlobalSettings(): { global: GlobalSettings; change: ChangeGlobal } {
  const { document, editGlobal } = useSettingsDraft();
  return {
    global: document?.global ?? {},
    change: (field, next) => editGlobal(field, (settings) => withoutEmpty(next(settings))),
  };
}
