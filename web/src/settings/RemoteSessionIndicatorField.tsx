import { useState } from "react";
import type { RemoteSessionIndicator } from "../api/remoteEngines";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { FieldRow } from "../ui/FieldRow";
import { fieldErrorText } from "../ui/form";
import { Segmented } from "../ui/surface";
import { chooseRemoteSessionIndicator, remoteSessionIndicators, useRemoteSessionIndicator } from "./remoteSessionIndicator";

const indicatorLabelKeys: Record<RemoteSessionIndicator, MessageKey> = {
  frame: "runTarget.indicator.frame",
  label: "runTarget.indicator.label",
  none: "runTarget.indicator.none",
};

// RemoteSessionIndicatorField は、リモートセッションを選んでいる間に画面へ出すもの（枠とラベル、ラベルだけ、表示なし）
// を選ぶ欄。プリセットではなくこのマシンのリモートセッションの一覧が持つ値なので、下書きにせず、選んだらすぐ
// このマシンに残す。一覧を読むまでは出さない。
export function RemoteSessionIndicatorField() {
  const t = useTranslate();
  const indicator = useRemoteSessionIndicator();
  const [failed, setFailed] = useState(false);
  if (indicator === null) return null;

  function choose(next: RemoteSessionIndicator) {
    setFailed(false);
    chooseRemoteSessionIndicator(next).catch(() => setFailed(true));
  }

  return (
    <FieldRow label={t("runTarget.indicator")} hint={t("runTarget.indicatorHint")} interactiveChildren>
      <div className="flex flex-col items-start gap-1">
        <Segmented
          label={t("runTarget.indicator")}
          value={indicator}
          options={remoteSessionIndicators.map((option) => ({ value: option, label: t(indicatorLabelKeys[option]) }))}
          onChange={choose}
        />
        {failed ? <p role="alert" className={fieldErrorText}>{t("runTarget.indicatorFailed")}</p> : null}
      </div>
    </FieldRow>
  );
}
