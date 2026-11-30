import { useTranslate } from "../i18n/context";
import { hintText } from "../ui/form";
import { Button } from "../ui/surface";
import { Tag } from "../ui/Tag";
import { chooseRemoteSessionPreset, useScreenPreset } from "./screenPreset";
import { useShownRunTarget, type SettingsPreset } from "./settingsStore";

// PresetUseStatus は、編集しているプリセットをどこが使っているかと、使う先にするボタンである。
//
// このマシンの画面では、このマシンが使うかだけを出す。リモートセッションでは、画面だけが読む設定を読むプリセット
// （この画面）と、接続先の sshc エンジンが使うプリセットが別になりうるので、両方を出す。接続先のプリセットを
// 選び直せば、その接続先の画面（PC など、この画面のプリセットを選んでいない画面）にも効く。
export function PresetUseStatus({ edited, inUse, blocked, blockedReason, onUseOnEngine, onFailure }: {
  edited: SettingsPreset;
  inUse: string;
  blocked: boolean;
  blockedReason: string | undefined;
  onUseOnEngine: () => void;
  onFailure: () => void;
}) {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  const onScreen = useScreenPreset().id;
  if (runTarget === null) {
    return edited.id === inUse
      ? <Tag tone="accent" truncate>{t("settings.presetInUse")}</Tag>
      : <Button small disabled={blocked} title={blockedReason} onClick={onUseOnEngine}>{t("settings.presetUseHere")}</Button>;
  }
  const useOnScreen = () => void chooseRemoteSessionPreset(runTarget, edited.id).catch(onFailure);
  return (
    <>
      {edited.id === onScreen
        ? <Tag tone="accent" truncate>{t("settings.presetOnScreen")}</Tag>
        : <Button small disabled={blocked} title={blockedReason} onClick={useOnScreen}>{t("settings.presetUseOnScreen")}</Button>}
      {edited.id === inUse
        ? <Tag truncate>{t("settings.presetInUseOn", { name: runTarget })}</Tag>
        : <Button small disabled={blocked} title={blockedReason} onClick={onUseOnEngine}>{t("settings.presetUseOn", { name: runTarget })}</Button>}
    </>
  );
}

// PresetEngineSettingsNote は、リモートセッションで接続先が使っていないプリセットを編集するとき、sshc エンジンが
// 読む設定は接続先が使うプリセットの値で動くことを知らせる。画面だけが読む設定は、この画面で使えば効く。
export function PresetEngineSettingsNote({ edited, inUse, inUseName }: { edited: SettingsPreset; inUse: string; inUseName: string }) {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  if (runTarget === null || edited.id === inUse) return null;
  return <p className={hintText}>{t("settings.presetEngineSettingsNote", { name: runTarget, preset: inUseName })}</p>;
}
