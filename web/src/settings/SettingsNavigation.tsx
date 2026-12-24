import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { opensInThisPage } from "../ui/linkClick";
import { PresetPicker } from "./PresetPicker";
import { settingsPageMeta, settingsTabPagePath, settingsTabPages, type SettingsGroup, type SettingsPage, type SettingsTab } from "./settingsRoute";
import { SettingsOwner } from "./SettingsOwner";
import { useSettingsTabs } from "./useSettingsTabs";

// ページの横に出すときの形。sticky: 長い設定のページをスクロールしても、一覧は横に見えたままにする。max-h: 一覧が
// ウィンドウより高いと、下の行はページを最後までスクロールしないと出てこないので、ウィンドウの高さ（上下の8pxを除く）に
// 収めて一覧の中でスクロールする。
const besidePage = "on-page-ground sticky top-2 hidden max-h-[calc(var(--app-viewport-height,100dvh)-1rem)] w-[220px] shrink-0 flex-col gap-0.5 self-start overflow-y-auto px-2.5 py-4 md:flex";

// ページの一覧。開いているページからほかのページへ1回で移れるように、ページの横に出す。設定の画面は相手ごとに別々で
// （SettingsOwner）、ここには、その相手のページだけを並べる。ほかの相手の設定へは Menu から移る。見出しで、画面の設定、
// そのマシンの sshc エンジンの設定、そのマシンと設定を共有するすべてのマシンに届く設定に分ける。画面の設定と
// sshc エンジンの設定はプリセットに置くので、クライアントの一覧では、編集するプリセットをその上で選ぶ。
// 行の見た目はサイドバーと同じ。PC ではサイドバーに出し（SettingsSidebar）、サイドバーを閉じているときはページの横に出す。
export function SettingsNavigation({
  tab,
  current,
  onNavigate,
  editingPreset,
  onEditPreset,
  inSidebar = false,
}: {
  tab: SettingsTab;
  current: SettingsPage | null;
  onNavigate: (path: string) => void;
  editingPreset: string;
  onEditPreset: (id: string) => void;
  // inSidebar は、サイドバーの中（SettingsSidebar）に出すか。そこでは、幅もスクロールもサイドバーのものに従う。
  inSidebar?: boolean;
}) {
  const t = useTranslate();
  const { remoteShown } = useSettingsTabs();
  const pages = settingsTabPages(tab, remoteShown);
  const groupHeadings: Partial<Record<SettingsGroup, string>> = {
    screen: t("settings.groupScreen"),
    engine: t("settings.groupEngine"),
    shared: t("settings.groupAllMachines"),
  };
  return (
    // 見出しは truncate で縮められる行になるので、shrink-0 で高さを保つ。
    <nav aria-label={t("settings.heading")} className={inSidebar ? "flex flex-col gap-0.5" : besidePage}>
      <h2 className="px-2 pb-2 text-xs font-medium text-ink-faint">{t("settings.heading")}</h2>
      <div className="mb-3 px-2"><SettingsOwner tab={tab} /></div>
      {/* 編集するプリセットは、画面の設定のページにも sshc エンジンの設定のページにも効くので、どちらの見出しよりも上に置く。 */}
      {tab !== "thisMachine" ? null : (
        <>
          <div className="shrink-0 truncate px-2 pb-1 text-2xs font-medium text-ink-faint">{t("settings.tabPreset")}</div>
          <PresetPicker layout="list" editing={editingPreset} onEdit={onEditPreset} />
        </>
      )}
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
              : <div className={`shrink-0 truncate px-2 pb-1 text-2xs font-medium text-ink-faint ${previous === undefined && tab !== "thisMachine" ? "" : "pt-3"}`}>{heading}</div>}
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
              <Icon name={meta.icon} className="size-4 shrink-0" />
              <span className="min-w-0 truncate">{t(meta.label)}</span>
            </a>
          </div>
        );
      })}
    </nav>
  );
}
