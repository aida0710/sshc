import { useTranslate } from "../i18n/context";
import type { DescribableControlProps } from "../ui/describeControl";
import { sizedControl } from "../ui/form";
import { useFieldError } from "../ui/fieldError";
import { wholeNumberEntry, wholeNumberOf } from "../ui/wholeNumberEntry";
import { useTypedSetting, type ParsedSetting } from "./useTypedSetting";

// IntegerSetting は、設定のページで打って入れる整数の欄。scale の単位で表示し（MiB の設定なら scale は 1 MiB）、下書きには
// 設定そのものの単位で渡す。空欄、整数でない字、表示の単位で数えて min〜max を外れる数は、打ったまま残して行の下に理由を
// 出し、直すまで保存させない。
//
// 欄の後ろに単位を付けられる。1つの行に1つだけ置くことも、文の中にいくつか並べることもできる。label は読み上げで使う欄の
// 名前で、目に見える名前は行が出す。行の説明は欄へ渡す。
export function IntegerSetting({ label, value, min, max, scale = 1, unit, widthClass, onChange, ...description }: {
  label: string;
  value: number;
  min: number;
  max: number;
  scale?: number;
  unit?: string;
  // widthClass is the input's width, such as "w-[80px]", written out here for Tailwind to find.
  widthClass: string;
  onChange: (value: number) => void;
} & DescribableControlProps) {
  const t = useTranslate();
  const typed = useTypedSetting<number>({
    text: String(value / scale),
    parse: (text): ParsedSetting<number> => {
      const wholeNumber = wholeNumberOf(text);
      return wholeNumber >= min && wholeNumber <= max
        ? { value: wholeNumber * scale }
        : { problem: t("settings.integerOutOfRange", { name: label, min, max }) };
    },
    onChange,
  });
  const described = useFieldError(typed.problem, description);
  return (
    <span className="inline-flex items-center gap-2">
      <input
        {...wholeNumberEntry}
        aria-label={label}
        {...described}
        value={typed.shown}
        onChange={(event) => typed.type(event.target.value)}
        onBlur={typed.leave}
        className={`${sizedControl(widthClass)} font-mono tabular-nums`}
      />
      {unit === undefined ? null : <span aria-hidden="true" className="text-xs text-ink-muted">{unit}</span>}
    </span>
  );
}
