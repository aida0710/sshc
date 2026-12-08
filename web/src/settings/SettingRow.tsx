import type { ComponentProps, ReactNode } from "react";
import { FieldRow } from "../ui/FieldRow";
import { useSettingAnchor } from "./settingSpotlight";

// SettingRow は、索引（settingsItems.ts）に載せた設定の行。setting は項目の id で、検索や URL で開かれたら、この行へ
// 画面を動かして光らせる。
export function SettingRow({ setting, ...row }: { setting: string } & Omit<ComponentProps<typeof FieldRow>, "rowProps">) {
  const anchor = useSettingAnchor(setting);
  return <FieldRow {...row} rowProps={anchor} />;
}

// SettingAnchor は、FieldRow に載らない項目（チェックボックスだけの行など）を包む印。className は、包んだ箱の形。
export function SettingAnchor({ setting, className, children }: { setting: string; className?: string; children: ReactNode }) {
  const anchor = useSettingAnchor(setting);
  return <div {...anchor} className={className}>{children}</div>;
}
