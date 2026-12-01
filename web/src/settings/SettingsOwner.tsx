import { Icon } from "../ui/icons";
import type { SettingsTab } from "./settingsRoute";
import { useSettingsTabs } from "./useSettingsTabs";

// SettingsOwner は、開いている設定が誰のものかを、Menu の帯の見出しと同じアイコン、名前、説明で言う。設定の画面は
// 相手ごとに別々で、ほかの相手の設定へは Menu から移る。
export function SettingsOwner({ tab }: { tab: SettingsTab }) {
  const owner = useSettingsTabs().tabs.find((candidate) => candidate.tab === tab);
  if (owner === undefined) return null;
  return (
    <div data-settings-owner={tab} className="flex min-w-0 items-center gap-2.5">
      <Icon name={owner.icon} className="size-[18px] shrink-0 text-accent" />
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium text-ink">{owner.label}</span>
        <span className="block truncate text-xs text-ink-faint">{owner.caption}</span>
      </span>
    </div>
  );
}
