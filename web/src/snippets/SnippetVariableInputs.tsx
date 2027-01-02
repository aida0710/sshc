import type { SnippetVariable } from "./api";
import { SnippetVariableValue } from "./SnippetVariableValue";
import { withSnippetInput } from "./snippetInputs";
import { FieldErrorContext, useReportedFieldErrors } from "../ui/fieldError";
import { control, fieldErrorText } from "../ui/form";

const variableInputClass = `mt-1 block ${control}`;

// SnippetVariableInputs は、スニペットの変数ごとに、名前と説明の下へ値の欄を並べる。欄を変えると、
// エンジンへ送る次の inputs を onChange に渡す。
export function SnippetVariableInputs({
  variables,
  inputs,
  inputErrors,
  onChange,
}: {
  variables: SnippetVariable[];
  inputs: Record<string, string>;
  // inputErrors は、値の誤りを、変数の名前ごとに持つ（useSnippetInputCheck）。
  inputErrors: ReadonlyMap<string, string>;
  onChange: (inputs: Record<string, string>) => void;
}) {
  return (
    <>
      {variables.map((variable) => (
        <VariableInput
          key={variable.name}
          variable={variable}
          value={inputs[variable.name] ?? ""}
          error={inputErrors.get(variable.name) ?? ""}
          onChange={(value) => onChange(withSnippetInput(inputs, variable.name, value))}
        />
      ))}
    </>
  );
}

// VariableInput は、変数1つの名前と説明、値の欄、値の誤りである。
function VariableInput({ variable, value, error, onChange }: {
  variable: SnippetVariable;
  value: string;
  error: string;
  onChange: (value: string) => void;
}) {
  const { reported, reportError } = useReportedFieldErrors();
  return (
    <div data-snippet-input className="text-xs text-ink-muted">
      <span>
        <code>{variable.name}</code>
        {variable.description ? ` · ${variable.description}` : ""}
      </span>
      <FieldErrorContext.Provider value={reportError}>
        <SnippetVariableValue variable={variable} value={value} label={variable.name} error={error} className={variableInputClass} onChange={onChange} />
      </FieldErrorContext.Provider>
      {[...reported].map(([id, text]) => <p key={id} id={id} aria-live="polite" className={`mt-1 ${fieldErrorText}`}>{text}</p>)}
    </div>
  );
}
