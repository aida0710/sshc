import { useTranslate } from "../i18n/context";
import { hintText, sizedControl } from "../ui/form";
import { presetName } from "./PresetPicker";
import { chooseRemoteSessionPreset, useScreenPreset } from "./screenPreset";
import { standardPresetId, useShownRunTarget, useThisMachineSettings } from "./settingsStore";

// RemoteSessionScreenPreset は、リモートセッションの Settings で、この画面の見た目と操作がこのマシンのプリセットで
// 決まることを知らせ、その接続先で読むこのマシンのプリセットを選ばせる。このマシンの Settings では何も出さない。
// 編集しているのは接続先のプリセットで、その見た目と操作の設定は、接続先自身の画面に効く。
export function RemoteSessionScreenPreset({ onFailure }: { onFailure: () => void }) {
  const t = useTranslate();
  const runTarget = useShownRunTarget();
  const presets = useThisMachineSettings().document?.presets ?? [{ id: standardPresetId }];
  const onScreen = useScreenPreset().id;
  if (runTarget === null) return null;
  return (
    <div data-remote-session-screen-preset className="flex flex-col gap-1.5 border-t border-hairline pt-2">
      <label className="flex flex-col gap-1">
        <span className="px-0.5 text-xs text-ink-faint">{t("settings.screenPresetLabel", { name: runTarget })}</span>
        <select className={sizedControl("w-full min-w-0")} value={onScreen}
          onChange={(event) => { void chooseRemoteSessionPreset(runTarget, event.target.value).catch(onFailure); }}>
          {presets.map((preset) => <option key={preset.id} value={preset.id}>{presetName(preset, t("settings.presetStandard"))}</option>)}
        </select>
      </label>
      <p className={hintText}>{t("settings.screenPresetNote", { name: runTarget })}</p>
    </div>
  );
}
