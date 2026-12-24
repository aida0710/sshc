import { useTranslate } from "../i18n/context";
import { PanelState } from "./PanelState";
import { Button } from "./surface";

// CodeLoadFailure は、画面の部品のコードを読み込めなかった場所に、その部品の代わりに出す。ブラウザは、一度届かなかった
// ファイルを取り直さないので、操作はページの再読み込みだけにする。
export function CodeLoadFailure() {
  const t = useTranslate();
  return (
    <PanelState
      tone="failed"
      title={t("codeLoad.failed")}
      detail={t("codeLoad.failedDetail")}
      action={<Button onClick={() => window.location.reload()}>{t("codeLoad.reloadPage")}</Button>}
      className="h-full"
    />
  );
}
