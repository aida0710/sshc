import type { DescribableControlProps } from "../ui/describeControl";
import { control } from "../ui/form";

export type Choice<Value extends string> = { value: Value; label: string };

// ChoiceSelect は、決まった選択肢から1つ選ぶ欄である。選んだ値は、選択肢の型のまま返す。FieldRow が渡す説明は
// select に渡す。
export function ChoiceSelect<Value extends string>({ value, choices, onChange, ...description }: {
  value: Value;
  choices: readonly Choice<Value>[];
  onChange: (value: Value) => void;
} & DescribableControlProps) {
  return (
    <select className={control} value={value} {...description}
      onChange={(event) => {
        const chosen = choices.find((choice) => choice.value === event.target.value);
        if (chosen !== undefined) onChange(chosen.value);
      }}>
      {choices.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
    </select>
  );
}
