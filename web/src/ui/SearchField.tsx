import { forwardRef, type InputHTMLAttributes } from "react";
import { control } from "./form";
import { Icon } from "./icons";
import { literalTextEntry } from "./softKeyboard";

// SearchFieldSize は、欄の大きさ。
// - field: ページ、ダイアログ、一覧の上。ほかの入力欄と同じ高さ。
// - toolbar: 印だけのボタン（IconButton の toolbar、28px）と1行に並ぶ、道具の帯の中。
export type SearchFieldSize = "field" | "toolbar";

const sizes: Record<SearchFieldSize, { icon: string; input: string }> = {
  field: { icon: "left-2.5", input: `${control} pl-8` },
  toolbar: { icon: "left-2", input: "h-8 w-full rounded-md border border-control-line bg-well py-1 pl-7 pr-2 text-xs placeholder:text-ink-faint md:h-7" },
};

type SearchFieldProps = {
  // label は読み上げの名前。placeholder を省くと、欄の中にも薄く出す。
  label: string;
  value: string;
  onChange: (value: string) => void;
  size?: SearchFieldSize;
  // className は、置き場所での幅や余白。欄の見た目は size で決める。
  className?: string;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "aria-label" | "value" | "onChange" | "size" | "className">;

// SearchField は、一覧を絞り込む・探す欄である。虫眼鏡の印の大きさと位置、欄の高さを1か所で決める。名前やパスは打った
// とおりに探すので、スマホのキーボードに、先頭の大文字や自動の修正をさせない（literalTextEntry）。
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { label, value, onChange, size = "field", className = "", placeholder = label, ...rest },
  ref,
) {
  const look = sizes[size];
  return (
    <span className={`relative block ${className}`}>
      <Icon name="search" className={`pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2 text-ink-faint ${look.icon}`} />
      <input
        {...literalTextEntry}
        {...rest}
        ref={ref}
        type="search"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className={look.input}
      />
    </span>
  );
});
