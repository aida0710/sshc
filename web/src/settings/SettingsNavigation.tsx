import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { opensInThisPage } from "../ui/linkClick";
import { PresetPicker } from "./PresetPicker";
import { settingsPageMeta, settingsTabPagePath, settingsTabPages, type SettingsGroup, type SettingsPage, type SettingsTab } from "./settingsRoute";
import { SettingsTabs } from "./SettingsTabs";
import { useSettingsTabs } from "./useSettingsTabs";

// ページの一覧。開いているページからほかのページへ1回で移れるように、ページの横に出す。いちばん上のタブで
// 誰の設定かを選び（SettingsTabs）、その下に、そのタブのページだけを並べる。プリセットのタブでは、編集する
// プリセットを一覧の上で選ぶ。マシンのタブでは、そのマシンだけの設定のあとに、そのマシンと設定を共有する
// すべてのマシンに届く設定を、見出しで分けて置く。行の見た目はサイドバーと同じ。
export function SettingsNavigation({
  tab,
  current,
  onNavigate,
  editingPreset,
  onEditPreset,
}: {
  tab: SettingsTab;
  current: SettingsPage | null;
  onNavigate: (path: string) => void;
  editingPreset: string;
  onEditPreset: (id: string) => void;
}) {
  const t = useTranslate();
  const { remoteShown } = useSettingsTabs();
  const pages = settingsTabPages(tab, remoteShown);
  const groupHeadings: Partial<Record<SettingsGroup, string>> = { shared: t("settings.scopeAllMachines") };
  return (
    // sticky: the list stays in view while a long settings page scrolls beside it.
    <nav aria-label={t("settings.heading")} className="sticky top-2 hidden w-[260px] shrink-0 flex-col gap-0.5 self-start px-2.5 py-4 md:flex">
      <h2 className="px-2 pb-2 text-xs font-medium text-ink-faint">{t("settings.heading")}</h2>
      <div className="mb-3"><SettingsTabs current={tab} onNavigate={onNavigate} /></div>
      {tab === "preset" ? <PresetPicker layout="list" editing={editingPreset} onEdit={onEditPreset} /> : null}
      {pages.map((page, index) => {
        const meta = settingsPageMeta[page];
        const previous = pages[index - 1];
        const startsGroup = previous !== undefined && settingsPageMeta[previous].group !== meta.group;
        const heading = groupHeadings[meta.group];
        const path = settingsTabPagePath(page, tab, remoteShown);
        const active = page === current;
        return (
          <div key={page} className="contents">
            {!startsGroup ? null : heading === undefined
              ? <div className="mx-2 my-2 border-t border-line" />
              : <div className="truncate px-2 pb-1 pt-3 text-2xs font-medium text-ink-faint">{heading}</div>}
            <a
              href={path}
              aria-current={active ? "page" : undefined}
              onClick={(event) => {
                if (!opensInThisPage(event)) return;
                event.preventDefault();
                onNavigate(path);
              }}
              className={`flex min-h-[30px] items-center gap-2.5 rounded-md px-2 text-ui ${
                active ? "bg-select-fill font-medium text-ink" : "text-ink-muted hover:bg-hover hover:text-ink"
              }`}
            >
              <Icon name={meta.icon} className={`size-4 shrink-0 ${active ? "text-accent" : ""}`} />
              <span className="min-w-0 truncate">{t(meta.label)}</span>
            </a>
          </div>
        );
      })}
    </nav>
  );
}
