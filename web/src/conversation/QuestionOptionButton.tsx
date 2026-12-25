import { OptionText } from "./OptionText";

// QuestionOptionButton は、問いの選択肢1つである。いくつも選べる問いでは四角、1つだけ選ぶ問いでは丸の印に、番号か、選んだ
// 印を出す。
export function QuestionOptionButton({ multiSelect, chosen, number, label, description, disabled = false, onClick }: {
  multiSelect: boolean;
  chosen: boolean;
  number: number;
  label: string;
  description: string | undefined;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" role={multiSelect ? "checkbox" : "radio"} aria-checked={chosen} disabled={disabled} onClick={onClick}
      className={`flex min-h-11 items-center gap-2.5 rounded-md border px-3 py-2 text-left text-ui text-ink ${chosen ? "border-accent bg-select-fill" : "border-control-line bg-card hover:bg-hover"}`}>
      <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center text-2xs ${multiSelect ? "rounded-sm" : "rounded-full"} ${chosen ? "bg-accent text-accent-ink" : "bg-well text-ink-muted"}`}>{chosen ? "✓" : number}</span>
      <OptionText label={label} description={description} />
    </button>
  );
}
