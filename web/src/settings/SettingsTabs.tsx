import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { opensInThisPage } from "../ui/linkClick";
import { settingsTabPagePath, settingsTabPages, type SettingsTab } from "./settingsRoute";
import { useSettingsTabs } from "./useSettingsTabs";

// SettingsTabs は、誰の設定を開くかを選ぶ帯: プリセット（画面の設定）、このマシン、リモートセッションの接続先。
// ページの一覧より先に選ぶものなので、Settings のいちばん上に、一覧とページの両方にまたがる幅で置く。名前の下に、
// 何の設定かを1行で添える。選ぶと、そのタブの最初のページへ移る。ページを移るリンクなので、タブの一覧ではなく
// ナビゲーションとして読み上げる。
export function SettingsTabs({ current, onNavigate }: { current: SettingsTab | null; onNavigate: (path: string) => void }) {
  const t = useTranslate();
  const { tabs, remoteShown } = useSettingsTabs();
  return (
    <nav aria-label={t("settings.tabsLabel")} className="flex min-w-0 gap-1.5 rounded-lg border border-line bg-well p-1.5">
      {tabs.map(({ tab, label, caption, icon }) => {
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
            className={`flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-3 py-2 transition-colors ${
              selected ? "bg-sidebar text-ink shadow-pane" : "text-ink-muted hover:bg-hover hover:text-ink"
            }`}
          >
            <Icon name={icon} className={`hidden size-[18px] shrink-0 md:block ${selected ? "text-accent" : ""}`} />
            <span className="min-w-0 flex-1 text-center md:text-left">
              <span className={`block truncate text-sm ${selected ? "font-medium" : ""}`}>{label}</span>
              <span className="hidden truncate text-xs text-ink-faint md:block">{caption}</span>
            </span>
          </a>
        );
      })}
    </nav>
  );
}
