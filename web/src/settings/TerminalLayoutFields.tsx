import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { backgroundFits, backgroundPositions, positionMatters, type BackgroundFit, type BackgroundPosition } from "../terminal/backgroundPlacement";
import { inactivePaneOpacities } from "../terminal/terminalDisplay";
import { paddings } from "../terminal/terminalLook";
import { ChoiceSelect } from "./ChoiceSelect";
import { SettingRow } from "./SettingRow";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";

const fitLabels: Record<BackgroundFit, MessageKey> = {
  cover: "terminal.backgroundFit.cover",
  contain: "terminal.backgroundFit.contain",
  stretch: "terminal.backgroundFit.stretch",
  original: "terminal.backgroundFit.original",
  tile: "terminal.backgroundFit.tile",
};

const positionLabels: Record<BackgroundPosition, MessageKey> = {
  "center": "terminal.backgroundPosition.center",
  "top-left": "terminal.backgroundPosition.top-left",
  "top": "terminal.backgroundPosition.top",
  "top-right": "terminal.backgroundPosition.top-right",
  "left": "terminal.backgroundPosition.left",
  "right": "terminal.backgroundPosition.right",
  "bottom-left": "terminal.backgroundPosition.bottom-left",
  "bottom": "terminal.backgroundPosition.bottom",
  "bottom-right": "terminal.backgroundPosition.bottom-right",
};

// 背景画像の配置と位置。接続先が選んだ画像にも効くので、このプリセットで画像を選んでいなくても出す。位置は、配置が
// 位置に従うときだけ選べる。2つの欄は、どちらも一番長い選択肢（英語の Fit whole image）が、スマホの大きい字でも収まる
// 11rem を取れるときだけ横に並べ、取れなければ縦に積む。
export function BackgroundPlacementField(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  return (
    <SettingRow setting="background-fit" reset={fieldReset(props, ["backgroundFit", "backgroundPosition"])} label={t("terminal.backgroundFitLabel")}
      hint={t("terminal.backgroundFitHint")} interactiveChildren>
      <span className="grid grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] gap-2 sm:gap-3">
        <ChoiceSelect aria-label={t("terminal.backgroundFitLabel")} value={draft.backgroundFit}
          choices={backgroundFits.map((fit) => ({ value: fit, label: t(fitLabels[fit]) }))}
          onChange={(next) => edit({ backgroundFit: next })} />
        {positionMatters(draft.backgroundFit) ? (
          <ChoiceSelect aria-label={t("terminal.backgroundPositionLabel")} value={draft.backgroundPosition}
            choices={backgroundPositions.map((position) => ({ value: position, label: t(positionLabels[position]) }))}
            onChange={(next) => edit({ backgroundPosition: next })} />
        ) : null}
      </span>
    </SettingRow>
  );
}

// 字の周りの余白と、分割したときの入力先ではないペインの薄さ。
export function TerminalLayoutFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  const paddingChoices = paddings.some((padding) => padding === draft.padding) ? paddings : [...paddings, draft.padding];
  return (
    <>
      <SettingRow setting="padding" reset={fieldReset(props, ["padding"])} label={t("terminal.paddingLabel")} hint={t("terminal.paddingHint")}>
        <ChoiceSelect value={String(draft.padding)}
          choices={paddingChoices.map((padding) => ({ value: String(padding), label: `${padding}px` }))}
          onChange={(next) => edit({ padding: Number(next) })} />
      </SettingRow>
      <SettingRow setting="inactive-pane-opacity" reset={fieldReset(props, ["inactivePaneOpacity"])} label={t("terminal.inactivePaneOpacityLabel")} hint={t("terminal.inactivePaneOpacityHint")}>
        <ChoiceSelect value={String(draft.inactivePaneOpacity)}
          choices={inactivePaneOpacities.map((opacity) => ({ value: String(opacity), label: opacity === 100 ? t("terminal.inactivePaneOpacity.off") : `${opacity}%` }))}
          onChange={(next) => edit({ inactivePaneOpacity: Number(next) })} />
      </SettingRow>
    </>
  );
}
