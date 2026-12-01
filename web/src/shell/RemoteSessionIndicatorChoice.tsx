import { useState } from "react";
import type { RemoteSessionIndicator } from "../api/remoteEngines";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { chooseRemoteSessionIndicator, remoteSessionIndicators, useRemoteSessionIndicator } from "../settings/remoteSessionIndicator";
import { Segmented } from "../ui/surface";

const indicatorLabelKeys: Record<RemoteSessionIndicator, MessageKey> = {
  frame: "runTarget.indicator.frame",
  label: "runTarget.indicator.label",
  none: "runTarget.indicator.none",
};

// RemoteSessionIndicatorChoice は、リモートセッションを選んでいる間に画面へ出すもの（枠とラベル、ラベルだけ、表示なし）
// を選ぶ欄。リモートセッションの一覧の下に置き、選んだらすぐ、このマシンに残す。一覧を読むまでは出さない。
export function RemoteSessionIndicatorChoice() {
  const t = useTranslate();
  const indicator = useRemoteSessionIndicator();
  const [failed, setFailed] = useState(false);
  if (indicator === null) return null;

  function choose(next: RemoteSessionIndicator) {
    setFailed(false);
    chooseRemoteSessionIndicator(next).catch(() => setFailed(true));
  }

  return (
    // 一覧はサイドバーの幅しか無いので、選択肢の左右の余白を詰めて、既定の幅で1行に収める。
    <div className="flex flex-col items-start gap-1 px-1 pb-1 pt-0.5 [&_button]:px-2">
      <p className="px-1 text-2xs font-semibold text-ink-faint">{t("runTarget.indicator")}</p>
      <Segmented
        label={t("runTarget.indicator")}
        value={indicator}
        options={remoteSessionIndicators.map((option) => ({ value: option, label: t(indicatorLabelKeys[option]) }))}
        onChange={choose}
        touchCompact
      />
      {failed ? <p role="alert" className="text-2xs leading-4 text-danger">{t("runTarget.indicatorFailed")}</p> : null}
    </div>
  );
}
