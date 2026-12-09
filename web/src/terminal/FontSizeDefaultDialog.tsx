import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { presetName } from "../settings/presetName";
import { useScreenPreset } from "../settings/screenPreset";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { saveFontSizeAsDefault } from "./savedFontSize";

// FontSizeDefaultDialog は、フォントサイズのティップの［既定にする］で、今の大きさ（size）をこの画面が読むプリセットの
// フォントサイズにしてよいかを確かめる。プリセットは開いているターミナルすべてが読むので、どれもすぐその大きさに
// なる。失敗は閉じずにこの中に出し、そのままやり直せるようにする（ConfirmDialog の「閉じずに待つ」）。保存できたら
// onSaved を呼び、閉じるのは呼び手が行う。
export function FontSizeDefaultDialog({ size, onSaved, onCancel }: { size: number; onSaved: () => void; onCancel: () => void }) {
  const t = useTranslate();
  const preset = useScreenPreset();
  const [failure, setFailure] = useState("");

  async function makeDefault() {
    setFailure("");
    try {
      await saveFontSizeAsDefault(size);
    } catch {
      // 設定の画面の［保存］と同じ文で知らせる。
      setFailure(t("settings.saveFailed"));
      return;
    }
    onSaved();
  }

  return (
    <ConfirmDialog
      id="terminal-font-size-default"
      heading={t("terminal.fontSizeDefaultHeading", { size })}
      body={<p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
        {t("terminal.fontSizeDefaultBody", { size, preset: presetName(preset, t("settings.presetStandard")) })}
      </p>}
      confirmKind="primary"
      confirmLabel={t("terminal.fontSizeMakeDefault")}
      busyLabel={t("busy.saving")}
      cancelLabel={t("terminal.fontSizeDefaultCancel")}
      onConfirm={makeDefault}
      onCancel={onCancel}
      error={failure}
    />
  );
}
