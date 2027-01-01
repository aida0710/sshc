import { useTranslate } from "../i18n/context";
import { useFieldError } from "../ui/fieldError";
import { PasswordInput } from "../ui/PasswordField";
import type { SnippetVariable } from "./api";
import { literalTextEntry } from "../ui/softKeyboard";

// SnippetVariableValue は、変数1つの値の欄である。真偽値は選択、シークレットはパスワードの欄、
// ほかは文字（整数なら数値）の欄である。空の欄は既定値を使うことを、欄の中の表示で示す。
export function SnippetVariableValue({
  variable,
  value,
  label,
  error,
  className,
  onChange,
}: {
  variable: SnippetVariable;
  value: string;
  label: string;
  // error は、値の誤りの文である（無ければ ""）。欄の下に出すのは、この欄を囲む行である（useFieldError）。
  error: string;
  className: string;
  onChange: (value: string) => void;
}) {
  const t = useTranslate();
  const described = useFieldError(error, {});
  const defaultPlaceholder =
    variable.default === undefined || variable.default === "" ? "" : t("workspace.useDefaultValue", { value: variable.default });
  if (variable.type === "boolean") {
    return (
      <select {...described} aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={className}>
        <option value="">
          {variable.default === undefined ? "" : t("workspace.useDefaultOption", { value: variable.default })}
        </option>
        {/* oxlint-disable-next-line sshc/no-literal-ui-text -- 変数に入る値そのもので、どの言語でも同じに書く */}
        <option value="true">true</option>
        {/* oxlint-disable-next-line sshc/no-literal-ui-text -- 変数に入る値そのもので、どの言語でも同じに書く */}
        <option value="false">false</option>
      </select>
    );
  }
  if (variable.type === "secret") {
    return <PasswordInput {...described} label={label} value={value} placeholder={defaultPlaceholder} onChange={onChange} className={className} />;
  }
  return (
    <input {...literalTextEntry} {...described}
      aria-label={label}
      type={variable.type === "integer" ? "number" : "text"}
      value={value}
      placeholder={defaultPlaceholder}
      onChange={(event) => onChange(event.target.value)}
      className={className}
    />
  );
}
