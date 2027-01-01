import { useInputLostOnLock } from "../routing/useDraftAcrossLock";
import type { SnippetVariable } from "./api";

// useSnippetInputsLostOnLock は、入力した変数の値が、ロックすると消えることを伝える。値はシークレットを含みうるので、
// スニペットの下書きと違って、ロックのあいだ残さない。variables は、画面に値の欄を出している変数である。
export function useSnippetInputsLostOnLock(variables: readonly SnippetVariable[], inputs: Record<string, string>): void {
  const entered = variables.filter((variable) => (inputs[variable.name] ?? "") !== "");
  useInputLostOnLock(entered.length > 0, entered.every((variable) => variable.type === "secret") ? "secrets" : "changes");
}
