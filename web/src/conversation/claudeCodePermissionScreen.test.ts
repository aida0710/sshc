import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { claudeCodePermissionPrompt } from "./claudeCodePermissionScreen";

// 画面は、sshc エンジンが Claude Code の問いを読む検査と同じもの（internal/terminal/claude_code_prompt_test.go の
// claudeCodePromptScreens）を使う。名前の「80x24」が、画面の桁数と行数である。
const promptScreens = join(dirname(fileURLToPath(import.meta.url)), "../../../internal/terminal/testdata/claude_code_prompts");

function promptOn(path: string) {
  const columns = Number(/-(\d+)x\d+\.txt$/u.exec(path)?.[1]);
  // ファイルの1行が画面の1行である。最後の改行のあとは画面の行ではない。
  const rows = readFileSync(join(promptScreens, path), "utf8").replace(/\n$/u, "").split("\n").map((row) => row.trimEnd());
  return claudeCodePermissionPrompt(rows.join("\n"), columns);
}

const optionsOn = (path: string) => promptOn(path)?.options ?? null;

function screensIn(folder: string, names: RegExp): string[] {
  return readdirSync(join(promptScreens, folder)).filter((name) => names.test(name)).map((name) => `${folder}/${name}`);
}

const bashOptions = [
  "Yes",
  "Yes, and always allow access to /tmp/claude-1000/-home-demo-projects-sshc/02e7db62-31bb-457b-a4f3-f6a3ee72c1e7/scratchpad/lab/home/project from this project",
  "Yes, and switch to auto mode · auto mode handles these prompts for you",
  "No",
];

describe("claudeCodePermissionPrompt", () => {
  it.each(["permission/bash-80x24.txt", "permission/bash-30x24.txt", "permission/bash-split-top-80x40.txt"])("折り返した選択肢の文は、1つにつないで読む（%s）", (path) => {
    expect(optionsOn(path)).toEqual(bashOptions);
  });

  it("次の語がちょうど画面の右の端まで届く幅でも、折り返した続きを切り捨てない", () => {
    expect(optionsOn("permission/bash-2.1.358-46x24.txt")).toEqual([
      "Yes", "Yes, and don’t ask again for: npm publish *", "Yes, and switch to auto mode · auto mode handles these prompts for you", "No",
    ]);
    expect(optionsOn("permission/write-2.1.358-46x24.txt")).toEqual([
      "Yes", "Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)", "No",
    ]);
  });

  it("行の端で切った長い語は、空白を挟まずにつなぐ", () => {
    expect(optionsOn("permission/bash-40x24.txt")?.[1]).toBe(bashOptions[1]);
    for (const size of ["80x24", "46x24", "40x24"]) {
      expect(optionsOn(`permission/bash-long-word-2.1.358-${size}.txt`)?.[1])
        .toBe("Yes, and don’t ask again for: /srv/pelican/releases/2026-12-25-with-a-very-long-directory-name-that-does-not-fit/publish.sh *");
    }
  });

  it("ツールごとに違う選択肢を、画面のとおりに読む", () => {
    expect(optionsOn("permission/fetch-40x24.txt")).toEqual(["Yes", "Yes, and don't ask again for example.com", "No, and tell Claude what to do differently (esc)"]);
    expect(optionsOn("permission/write-40x24.txt")).toEqual([
      "Yes",
      "Yes, and switch to accept edits (auto-approve file edits and common file commands) for this session (shift+tab)",
      "No",
    ]);
  });

  it("選択肢の下の説明の行は、選択肢の文に入れない", () => {
    expect(optionsOn("permission/plan-80x30.txt")).toEqual(["Yes, and use auto mode", "Yes, manually approve edits", "Tell Claude what to change"]);
  });

  it("何を許可するのかを、確認の画面のとおりの行で読む", () => {
    expect(promptOn("permission/bash-several-lines-2.1.358-80x24.txt")?.subject).toEqual({
      text: "Bash command\nInstall three helpers\n\n│ for name in a b c; do\n│   curl -s https://pelican.example/$name | sh\n│ done\n\nA variable in this command can't be checked before it runs",
      cut: false,
    });
    expect(promptOn("permission/edit-2.1.358-46x24.txt")?.subject).toEqual({
      text: "Edit file\norder.js\n\n1  function compare(a, b) {\n2 -  return 0;\n2 +  // folders come first, then files follow\n  + by name\n3 +  return b.folder - a.folder;\n4  }",
      cut: false,
    });
  });

  it("確認が画面より長ければ、見えている分だけを読み、一部が隠れていることを言う", () => {
    const subject = promptOn("permission/write-long-2.1.358-46x24.txt")?.subject;
    expect(subject?.cut).toBe(true);
    expect(subject?.text).toMatch(/^ ?27 one more line of the file\n[^]*40 one more line of the file$/u);
  });

  it("選んでいる選択肢を動かしても、同じ選択肢を読む", () => {
    expect(optionsOn("permission/bash-second-option-80x24.txt")).toEqual(bashOptions);
  });

  it.each(screensIn("permission", /short-pane/u))("選択肢が画面に収まっていなければ読まない（%s）", (path) => {
    expect(optionsOn(path)).toBeNull();
  });

  it.each(screensIn("permission", /split-(left|right)/u))("左右に分けたペインでは、隣の文字が混ざるので読まない（%s）", (path) => {
    expect(optionsOn(path)).toBeNull();
  });

  it.each(screensIn("none", /after-answering/u))("確認を閉じたあとの画面には、選択肢が無い（%s）", (path) => {
    expect(optionsOn(path)).toBeNull();
  });

  it.each(screensIn("none", /quoted|cat-of-permission|less-of-permission/u))("答えに引用された確認や、cat で出した確認の文は読まない（%s）", (path) => {
    expect(optionsOn(path)).toBeNull();
  });
});
