import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/context";
import type { SnippetDraft, SnippetStep } from "./api";
import { commandProblemMessage, fieldsAreValid, snippetDraftProblems } from "./snippetDraftProblems";

const t = ((key) => key) as Translate;

const uptime: SnippetDraft = { name: "Uptime", description: "", command: "uptime", variables: [] };

function stepsDraft(...steps: SnippetStep[]): SnippetDraft {
  return { ...uptime, command: "", steps };
}

describe("commandProblemMessage", () => {
  it("変数の指定として読めない {{ のあるコマンドだけを断る", () => {
    expect(commandProblemMessage(t, "systemctl status {{unit}}")).toBe("");
    expect(commandProblemMessage(t, "docker ps --format '{{.Names}}'")).toBe("snippets.refusal.placeholderMalformed");
    expect(commandProblemMessage(t, "echo {{unit")).toBe("snippets.refusal.placeholderMalformed");
  });

  it("変数が33個あるコマンドは、変数の数を理由に断る", () => {
    const command = Array.from({ length: 33 }, (_, index) => `{{v${index}}}`).join(" ");
    expect(commandProblemMessage(t, command)).toBe("snippets.refusal.tooManyVariables");
  });
});

describe("snippetDraftProblems", () => {
  it("保存できる下書きには、理由を返さない", () => {
    const problems = snippetDraftProblems(t, uptime);
    expect(fieldsAreValid(problems)).toBe(true);
    expect(problems.unfilled).toBe("");
  });

  it("まだ入力していない欄は誤りとせず、先に入力する欄を返す", () => {
    const empty = snippetDraftProblems(t, { ...uptime, name: "", command: "" });
    expect(fieldsAreValid(empty)).toBe(true);
    expect(empty.unfilled).toBe("snippets.needsName");
    expect(snippetDraftProblems(t, { ...uptime, command: "" }).unfilled).toBe("snippets.needsCommand");
    expect(snippetDraftProblems(t, stepsDraft()).unfilled).toBe("snippets.needsStep");
  });

  // 日本語は1文字が3バイトなので、上限の2048は683文字で超える。
  it("長すぎる説明は、説明の欄の誤りにする", () => {
    expect(snippetDraftProblems(t, { ...uptime, description: "踏".repeat(683) }).description).toBe("snippets.refusal.descriptionTooLong");
    expect(snippetDraftProblems(t, { ...uptime, description: "踏".repeat(682) }).description).toBe("");
  });

  it("手順の誤りは、どの手順のどちらの欄かを返す", () => {
    const login: SnippetStep = { wait: "Password:", send: "{{password}}", enter: true };
    expect(snippetDraftProblems(t, stepsDraft(login)).steps).toBeNull();
    expect(snippetDraftProblems(t, stepsDraft(login, { wait: " ", send: "enable", enter: true })).steps?.field).toEqual({ index: 1, name: "wait" });
    expect(snippetDraftProblems(t, stepsDraft({ send: "", enter: false }, login)).steps?.field).toEqual({ index: 0, name: "send" });
  });
});
