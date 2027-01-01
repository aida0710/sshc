import { useEffect, useState, type RefObject } from "react";
import { useTranslate } from "../i18n/context";
import type { SnippetVariable } from "./api";
import { snippetInputProblem } from "./snippetInputProblem";
import { snippetRefusalMessage } from "./snippetRefusal";

// firstInvalidInput は、誤りのある変数の値の欄である。data-snippet-input は、値の欄を囲む要素に付ける。
const firstInvalidInput = '[data-snippet-input] [aria-invalid="true"]';

// useSnippetInputCheck は、変数の値の誤りを、欄の下に出す文にする。まだ入力していない欄は、値を使う操作を押すまで誤りと
// 言わない。
export function useSnippetInputCheck({ snippetId, variables, inputs, containerRef }: {
  snippetId: string;
  // variables は、画面に値の欄を出している変数である。
  variables: readonly SnippetVariable[];
  inputs: Record<string, string>;
  // containerRef は、値の欄を含む要素である。
  containerRef: RefObject<HTMLElement | null>;
}) {
  const t = useTranslate();
  // refused は、値が足りないか誤っていて止めた操作である。別のスニペットを選んだら、空の欄を誤りと言わない状態に戻る。
  const [refused, setRefused] = useState({ snippetId: "", times: 0 });
  const missingShown = refused.times > 0 && refused.snippetId === snippetId;

  const inputErrors = new Map<string, string>();
  for (const variable of variables) {
    const problem = snippetInputProblem(variable, inputs[variable.name] ?? "");
    if (problem === null || (problem.reason === "variable_missing" && !missingShown)) continue;
    inputErrors.set(variable.name, snippetRefusalMessage(t, problem));
  }

  // 押したボタンは値の欄から離れた所にあることがあるので、止めた理由を出した欄へフォーカスを移す。
  useEffect(() => {
    if (refused.times > 0) containerRef.current?.querySelector<HTMLElement>(firstInvalidInput)?.focus();
  }, [containerRef, refused]);

  // stopForInputs は、used の値に足りないか誤っているものがあれば、欄に理由を出して true を返す。呼び手は操作をやめる。
  // used は保存済みの変数で、画面の欄と型が違うことがある。欄に理由を出せない誤りでは止めず、エンジンに断らせる。止めると、
  // 何も起きないように見える。
  function stopForInputs(used: readonly SnippetVariable[]): boolean {
    const isRefused = (variable: SnippetVariable) => snippetInputProblem(variable, inputs[variable.name] ?? "") !== null;
    const refusedFields = new Set(variables.filter(isRefused).map((variable) => variable.name));
    if (!used.some((variable) => refusedFields.has(variable.name) && isRefused(variable))) return false;
    setRefused(({ times }) => ({ snippetId, times: times + 1 }));
    return true;
  }

  return { inputErrors, stopForInputs };
}
