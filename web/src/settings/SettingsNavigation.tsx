import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { opensInThisPage } from "../ui/linkClick";
import { PresetPicker } from "./PresetPicker";
import { settingsPageMeta, settingsTabPagePath, settingsTabPages, type SettingsGroup, type SettingsPage, type SettingsTab } from "./settingsRoute";
import { SettingsOwner } from "./SettingsOwner";
import { useSettingsTabs } from "./useSettingsTabs";

// ページの一覧。開いているページからほかのページへ1回で移れるように、ページの横に出す。設定の画面は相手ごとに別々で
// （SettingsOwner）、ここには、その相手のページだけを並べる。ほかの相手の設定へは Menu から移る。見出しで、画面の設定
// （プリセット。このマシンにだけあり、編集するものを見出しの下で選ぶ）、そのマシンの sshc エンジンの設定、
// そのマシンと設定を共有するすべてのマシンに届く設定に分ける。行の見た目はサイドバーと同じ。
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
  const groupHeadings: Partial<Record<SettingsGroup, string>> = {
    screen: t("settings.tabPreset"),
    engine: t("settings.groupEngine"),
    shared: t("settings.scopeAllMachines"),
  };
  return (
    // sticky: the list stays in view while a long settings page scrolls beside it.
    <nav aria-label={t("settings.heading")} className="sticky top-2 hidden w-[220px] shrink-0 flex-col gap-0.5 self-start px-2.5 py-4 md:flex">
      <h2 className="px-2 pb-2 text-xs font-medium text-ink-faint">{t("settings.heading")}</h2>
      <div className="mb-3 px-2"><SettingsOwner tab={tab} /></div>
      {pages.map((page, index) => {
        const meta = settingsPageMeta[page];
        const previous = pages[index - 1];
        const startsGroup = previous === undefined || settingsPageMeta[previous].group !== meta.group;
        const heading = groupHeadings[meta.group];
        const path = settingsTabPagePath(page, tab, remoteShown);
        const active = page === current;
        return (
          <div key={page} className="contents">
            {!startsGroup ? null : heading === undefined
              ? <div className="mx-2 my-2 border-t border-line" />
              : <div className={`truncate px-2 pb-1 text-2xs font-medium text-ink-faint ${previous === undefined ? "" : "pt-3"}`}>{heading}</div>}
            {startsGroup && meta.group === "screen" ? <PresetPicker layout="list" editing={editingPreset} onEdit={onEditPreset} /> : null}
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
