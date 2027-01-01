import { describe, expect, it } from "vitest";
import type { SnippetVariable } from "./api";
import { snippetInputProblem } from "./snippetInputProblem";

const lines: SnippetVariable = { name: "lines", type: "integer", required: true };
const reasonOf = (variable: SnippetVariable, value: string) => snippetInputProblem(variable, value)?.reason ?? null;

describe("snippetInputProblem", () => {
  it("必須で既定値の無い変数だけ、空の欄を断る", () => {
    expect(reasonOf(lines, "")).toBe("variable_missing");
    expect(reasonOf({ ...lines, default: "10" }, "")).toBeNull();
    expect(reasonOf({ ...lines, required: false }, "")).toBeNull();
  });

  it("整数の変数は、整数でない値と、64ビットに収まらない値を断る", () => {
    expect(reasonOf(lines, "-20")).toBeNull();
    expect(reasonOf(lines, "1.5")).toBe("variable_not_integer");
    expect(reasonOf(lines, "1e5")).toBe("variable_not_integer");
    expect(reasonOf(lines, "9223372036854775807")).toBeNull();
    expect(reasonOf(lines, "9223372036854775808")).toBe("variable_out_of_range");
  });

  it("文字列の変数には、数字でない値も入力できる", () => {
    expect(reasonOf({ ...lines, type: "string" }, "1.5")).toBeNull();
  });
});
