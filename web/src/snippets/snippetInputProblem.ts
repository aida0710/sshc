import { maxSnippetVariableValueBytes } from "../rules/generated";
import { byteLength } from "../rules/rules";
import type { SnippetVariable } from "./api";
import type { SnippetRefusal } from "./snippetRefusal";

// integerBits は、整数の変数の大きさである。エンジンは、値を int64 として読む（internal/snippets/expand.go）。
const integerBits = 64;

// snippetInputProblem は、変数の欄の値を、エンジンが受け取れない理由を返す（受け取れれば null）。空の欄は、値を送らない
// ことを表す（snippetInputs.ts の withSnippetInput）。
export function snippetInputProblem(variable: SnippetVariable, value: string): SnippetRefusal | null {
  const name = variable.name;
  if (value === "") return variable.required === true && variable.default === undefined ? { reason: "variable_missing", variable: name } : null;
  if (byteLength(value) > maxSnippetVariableValueBytes) return { reason: "variable_too_long", variable: name, limit: maxSnippetVariableValueBytes };
  if (variable.type !== "integer") return null;
  if (!/^[+-]?\d+$/.test(value)) return { reason: "variable_not_integer", variable: name };
  const number = BigInt(value);
  return BigInt.asIntN(integerBits, number) === number ? null : { reason: "variable_out_of_range", variable: name };
}
