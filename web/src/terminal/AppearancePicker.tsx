import { control } from "../ui/form";

type Choice = { readonly name: string; readonly label: string };

type AppearancePickerProps = {
  // label は、選択欄の名前。行の名前と同じにして、選択肢の文字が名前に混ざらないようにする。
  label: string;
  choices: readonly Choice[];
  value: string;
  onChange: (next: string) => void;
  unchosen: string;
};

export function AppearancePicker({ label, choices, value, onChange, unchosen }: AppearancePickerProps) {
  return (
    <select aria-label={label} className={control} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{unchosen}</option>
      {choices.map((choice) => (
        <option key={choice.name} value={choice.name}>
          {choice.label}
        </option>
      ))}
    </select>
  );
}
