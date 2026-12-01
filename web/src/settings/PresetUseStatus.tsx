import { useTranslate } from "../i18n/context";
import { hintText } from "../ui/form";
import { Button } from "../ui/surface";
import { Tag } from "../ui/Tag";
import { useShownRunTarget, type SettingsPreset } from "./settingsStore";

// PresetUseStatus は、編集しているプリセットを sshc エンジンが使っているかと、使う先にするボタンである。
// リモートセッションでは、編集しているのは接続先のプリセットで、使うのも接続先の sshc エンジンである。
export function PresetUseStatus({ edited, inUse, blocked, blockedReason, onUseOnEngine }: {
  edited: SettingsPreset;
  inUse: string;
  blocked: boolean;
  blockedReason: string | undefined;
  onUseOnEngine: () => void;
}) {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  if (edited.id === inUse) {
    return runTarget === null
      ? <Tag tone="accent" truncate>{t("settings.presetInUse")}</Tag>
      : <Tag tone="accent" truncate>{t("settings.presetInUseOn", { name: runTarget })}</Tag>;
  }
  return (
    <Button small disabled={blocked} title={blockedReason} onClick={onUseOnEngine}>
      {runTarget === null ? t("settings.presetUseHere") : t("settings.presetUseOn", { name: runTarget })}
    </Button>
  );
}

// PresetEngineSettingsNote は、リモートセッションで接続先が使っていないプリセットを編集するとき、sshc エンジンが
// 読む設定は接続先が使うプリセットの値で動くことを知らせる。
export function PresetEngineSettingsNote({ edited, inUse, inUseName }: { edited: SettingsPreset; inUse: string; inUseName: string }) {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  if (runTarget === null || edited.id === inUse) return null;
  return <p className={hintText}>{t("settings.presetEngineSettingsNote", { name: runTarget, preset: inUseName })}</p>;
}
