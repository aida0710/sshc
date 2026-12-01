import { useTranslate } from "../i18n/context";
import { opensInThisPage } from "../ui/linkClick";
import { segmentClass, segmentedStrip } from "../ui/segmentedStyle";
import { settingsTabPagePath, settingsTabPages, type SettingsTab } from "./settingsRoute";
import { useSettingsTabs } from "./useSettingsTabs";

// SettingsTabs は、誰の設定を開くかを選ぶ帯: プリセット（画面の設定）、このマシン、リモートセッションの接続先。
// ページの一覧より先に選ぶものなので、Settings のいちばん上に置く。選ぶと、そのタブの最初のページへ移る。
// ページを移るリンクなので、タブの一覧ではなくナビゲーションとして読み上げる。
export function SettingsTabs({ current, onNavigate }: { current: SettingsTab | null; onNavigate: (path: string) => void }) {
  const t = useTranslate();
  const { tabs, remoteShown } = useSettingsTabs();
  return (
    <nav aria-label={t("settings.tabsLabel")} className={`${segmentedStrip} flex w-full min-w-0`}>
      {tabs.map(({ tab, label }) => {
        const first = settingsTabPages(tab, remoteShown)[0];
        if (first === undefined) return null;
        const path = settingsTabPagePath(first, tab, remoteShown);
        const selected = tab === current;
        return (
          <a
            key={tab}
            href={path}
            data-settings-tab={tab}
            aria-current={selected ? "true" : undefined}
            onClick={(event) => {
              if (!opensInThisPage(event)) return;
              event.preventDefault();
              if (!selected) onNavigate(path);
            }}
            // 接続名は長さが決まらないので、縮むのはそのタブだけにする。
            className={`${segmentClass(selected)} flex items-center justify-center !px-1.5 ${tab === "remote" ? "min-w-0 flex-1" : remoteShown ? "shrink-0" : "flex-1"} ${selected ? "font-medium" : ""}`}
          >
            <span className="min-w-0 truncate">{label}</span>
          </a>
        );
      })}
    </nav>
  );
}
