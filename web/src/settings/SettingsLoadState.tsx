import { useTranslate } from "../i18n/context";
import { PanelState, type PanelStateLayout } from "../ui/PanelState";
import { Button, Notice } from "../ui/surface";
import { useSettingsDraft } from "./settingsDraftContext";
import { refreshSettings } from "./settingsStore";

// SettingsLoadState は、設定をまだ読めていない Settings のページに出す。読んでいる間は読み込み中を、最初の読み込みに
// 失敗したらその知らせと［再試行］を出し、読めたら何も出さない。どのページも同じ設定の文書を読むので、ページごとに
// 言い分けない。layout は読み込み中の形で、欄を閉じたまま見せるページ（ターミナル、Vault の自動ロック）は1行にする。
export function SettingsLoadState({ layout = "block" }: { layout?: PanelStateLayout }) {
  const t = useTranslate();
  const { document, loadFailed } = useSettingsDraft();
  if (document !== null) return null;
  if (!loadFailed) return <PanelState layout={layout} tone="loading" title={t("settings.loading")} />;
  return (
    <Notice tone="danger" actions={<Button small onClick={() => void refreshSettings()}>{t("shell.bootstrapRetry")}</Button>}>
      {t("settings.loadFailed")}
    </Notice>
  );
}
