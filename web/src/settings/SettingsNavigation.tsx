import { Fragment } from "react";
import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { opensInThisPage } from "../ui/linkClick";
import { PresetPicker } from "./PresetPicker";
import { settingsPageMeta, settingsPages, type SettingsGroup, type SettingsPage } from "./settingsRoute";
import { useShownRunTarget } from "./settingsStore";

const groupOrder: readonly SettingsGroup[] = ["screen", "engine", "shared", "actions"];

// ページの一覧。開いているページからほかのページへ1回で移れるように、ページの横に出す。グループは、設定の
// 置き場所で分ける: 画面の設定（このマシンのプリセット。上で編集するものを選ぶ）と、sshc エンジンの設定
// （選んでいるリモートセッションのエンジン。選んでいなければこのマシン）と、そのエンジンと設定を共有する
// すべてのマシンに届く設定。そのエンジンのセッションへの操作は、
// 名前の代わりに線で区切って最後に置く。行の見た目はサイドバーと同じ。
export function SettingsNavigation({
  current,
  onNavigate,
  editingPreset,
  onEditPreset,
}: {
  current: SettingsPage | null;
  onNavigate: (path: string) => void;
  editingPreset: string;
  onEditPreset: (id: string) => void;
}) {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  const groupLabels: Record<SettingsGroup, string | null> = {
    screen: t("settings.groupScreen"),
    engine: runTarget ?? t("settings.groupThisMachine"),
    shared: t("settings.scopeAllMachines"),
    actions: null,
  };
  return (
    // sticky: the list stays in view while a long settings page scrolls beside it.
    <nav aria-label={t("settings.heading")} className="sticky top-2 hidden w-[220px] shrink-0 flex-col gap-0.5 self-start px-2.5 py-4 md:flex">
      <h2 className="px-2 pb-2 text-xs font-medium text-ink-faint">{t("settings.heading")}</h2>
      {groupOrder.map((group) => {
        const label = groupLabels[group];
        return (
          <Fragment key={group}>
            {label === null
              ? <div className="mx-2 my-2 border-t border-line" />
              : <div className="truncate px-2 pb-1 pt-3 text-2xs font-medium text-ink-faint first-of-type:pt-0">{label}</div>}
            {group === "screen" ? <PresetPicker layout="list" editing={editingPreset} onEdit={onEditPreset} /> : null}
            {settingsPages.filter((page) => settingsPageMeta[page].group === group).map((page) => {
              const meta = settingsPageMeta[page];
              const active = page === current;
              return (
                <a
                  key={page}
                  href={meta.path}
                  aria-current={active ? "page" : undefined}
                  onClick={(event) => {
                    if (!opensInThisPage(event)) return;
                    event.preventDefault();
                    onNavigate(meta.path);
                  }}
                  className={`flex min-h-[30px] items-center gap-2.5 rounded-md px-2 text-ui ${
                    active ? "bg-select-fill font-medium text-ink" : "text-ink-muted hover:bg-hover hover:text-ink"
                  }`}
                >
                  <Icon name={meta.icon} className={`size-4 shrink-0 ${active ? "text-accent" : ""}`} />
                  <span className="min-w-0 truncate">{t(meta.label)}</span>
                </a>
              );
            })}
          </Fragment>
        );
      })}
    </nav>
  );
}
