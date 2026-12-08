import { useTranslate } from "../i18n/context";
import { revealOnHover } from "./ActionMenu";
import { IconButton } from "./IconButton";
import { Icon } from "./icons";
import { Presence } from "./Presence";

// FieldReset は、行の値を既定へ戻す操作。changed は、今の値（保存していない変更を含む）が既定と違うか。
export type FieldReset = { changed: boolean; onReset: () => void };

// ResetToDefaultButton は、既定から変えた欄の行の名前の右に出す、既定に戻すボタン。PC の組み方ではポインターを
// 行に置いたとき（とキーボードで行に入ったとき）だけ、スマホの組み方では常に出す（revealOnHover）。値が既定に戻ると
// 縮みながら消え、変えると名前の右から出てくる（index.css の .sshc-reset-default）。
// name は欄の名前で、読み上げと吹き出しで、どの欄を戻すかを言う。
export function ResetToDefaultButton({ name, reset }: { name: string | null; reset: FieldReset }) {
  const t = useTranslate();
  const label = name === null ? t("settings.resetToDefault") : t("settings.resetFieldToDefault", { name });
  return (
    <div className={`flex ${revealOnHover}`}>
      <Presence>
        {reset.changed ? (
          // スマホの組み方でも、名前の行の高さに収まる大きさのまま描き、押せる範囲だけを周りへ 8px 広げる（after）。44px で
          // 描くと下の欄に重なり、欄を押したつもりで戻してしまう。押し違えても、保存の帯の［変更を破棄］で戻せる。
          <IconButton label={label} size="compact" tone="faint" touchCompact data-reset-default=""
            className="sshc-reset-default relative after:absolute after:-inset-2 after:content-['']" onClick={reset.onReset}>
            <Icon name="resetToDefault" className="size-3.5" />
          </IconButton>
        ) : null}
      </Presence>
    </div>
  );
}
