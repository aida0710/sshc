import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { shownScreenCells } from "../terminal/screenWaits";
import { claudeCodeTurnOnScreen, type ClaudeCodeTurn } from "./claudeCodeTurnScreen";

// 本物の Claude Code の画面（make qa-claude-code が撮る）である。名前の終わりは、画面の桁数と行数である。
const here = dirname(fileURLToPath(import.meta.url));
const turnScreens = join(here, "testdata/claude_code_turn");
const inputScreens = join(here, "testdata/claude_code_input");
const promptScreens = join(here, "../../../internal/terminal/testdata/claude_code_prompts");

function recordedScreens(folder: string): [string, string][] {
  return readdirSync(folder).filter((name) => /-\d+x\d+\.(?:ansi|txt)$/u.test(name)).map((name) => [name, join(folder, name)]);
}

async function turnOf(rows: readonly string[], size: { cols: number; rows: number }): Promise<ClaudeCodeTurn | null> {
  const view = new Terminal({ ...size, allowProposedApi: true });
  await new Promise<void>((resolve) => view.write(rows.join("\r\n"), resolve));
  const turn = claudeCodeTurnOnScreen(shownScreenCells(view));
  view.dispose();
  return turn;
}

function recordedTurn(path: string): Promise<ClaudeCodeTurn | null> {
  const [, cols, rows] = /-(\d+)x(\d+)\.\w+$/u.exec(path)!;
  return turnOf(readFileSync(path, "utf8").trimEnd().split("\n"), { cols: Number(cols), rows: Number(rows) });
}

const size = { cols: 60, rows: 16 };
const rule = "─".repeat(size.cols);
const input = [rule, "❯ ", rule, "  ⏵⏵ auto mode on · esc to interrupt"];

describe("claudeCodeTurnOnScreen", () => {
  it.each(recordedScreens(join(turnScreens, "replying")))("返事を書いている画面（%s）から、最後の数行を読む", async (_name, path) => {
    const turn = await recordedTurn(path);
    expect(turn).toMatchObject({ kind: "replying" });
    const lines = turn?.kind === "replying" ? turn.lines : [];
    expect(lines.at(-1)).toBe("This is the last whole line so far");
    expect(lines).toHaveLength(6);
  });

  it.each(recordedScreens(join(turnScreens, "retrying")))("API を再試行している画面（%s）から、理由と回数と秒数を読む", async (name, path) => {
    expect(await recordedTurn(path)).toEqual({
      kind: "retrying", attempt: 4, limit: 10, seconds: expect.any(Number) as number,
      reason: name.includes("lost-connection") ? "Connection dropped (ECONNRESET)" : expect.stringMatching(/^(?:429 Too many requests|Rate limited)$/u) as string,
    });
  });

  it.each(recordedScreens(join(turnScreens, "background")))("返事を終えたか止められて、バックグラウンドのものを待っている画面（%s）を、そう読む", async (_name, path) => {
    expect(await recordedTurn(path)).toEqual({ kind: "background" });
  });

  it.each(recordedScreens(join(turnScreens, "neither")))("どれも出ていない画面（%s）からは、何も読まない", async (_name, path) => {
    expect(await recordedTurn(path)).toBeNull();
  });

  // 質問や許可の画面には入力欄が無い。入力欄の見本は、返事を書いていない画面である。
  it.each([
    ...recordedScreens(join(promptScreens, "question")), ...recordedScreens(join(promptScreens, "permission")),
    ...recordedScreens(join(inputScreens, "empty")), ...recordedScreens(join(inputScreens, "typed")),
  ])("ほかの画面（%s）を、再試行や書きかけの返事、バックグラウンドの待ちと読み違えない", async (_name, path) => {
    expect(await recordedTurn(path)).toBeNull();
  });

  // 書き終えた返事の画面が混ざるので、再試行ともバックグラウンドの待ちとも読まないことだけを確かめる（Claude Code の
  // 状態の報告が、作業中でない）。
  it.each(recordedScreens(join(promptScreens, "none")))("質問でも許可でもない画面（%s）を、再試行やバックグラウンドの待ちと読み違えない", async (_name, path) => {
    expect(["retrying", "background"]).not.toContain((await recordedTurn(path))?.kind);
  });

  it("送った文や返事が同じ言葉で終わっていても、バックグラウンドの待ちとは読まない", async () => {
    expect(await turnOf(["● 前の返事です。", "", "❯ is the server still running", "", ...input], size)).toBeNull();
    expect(await turnOf(["● The server is still running", "", ...input], size)).toEqual({ kind: "replying", lines: ["The server is still running"] });
  });

  it("止めたあとに次の作業が始まった画面は、バックグラウンドの待ちと読まない", async () => {
    expect(await turnOf(["  ⎿  Interrupted · What should Claude do instead?", "", "❯ テストから書いて", "", "✻ Misting… (3s · ↓ 12 tokens)", "", ...input], size)).toBeNull();
  });

  it("終えたことだけを言う行は、バックグラウンドの待ちと読まない", async () => {
    expect(await turnOf(["● Done.", "", "✻ Cooked for 3s · done 2:32 PM", "", ...input], size)).toBeNull();
  });

  it("理由が出る前の再試行には、理由が無い", async () => {
    expect(await turnOf(["❯ hello", "", "✻ API error · retrying in 1s · attempt 1/10", "", ...input], size))
      .toEqual({ kind: "retrying", reason: "", attempt: 1, limit: 10, seconds: 1 });
  });

  it("試している最中の再試行には、秒数が無い", async () => {
    expect(await turnOf(["❯ hello", "", "✻ 429 Too many requests · retrying… · attempt 5/10", "", ...input], size))
      .toEqual({ kind: "retrying", reason: "429 Too many requests", attempt: 5, limit: 10, seconds: null });
  });

  it("返事が再試行の行を引いていても、再試行とは読まない", async () => {
    expect(await turnOf(["● API error · retrying in 4s · attempt 4/10", "", ...input], size))
      .toEqual({ kind: "replying", lines: ["API error · retrying in 4s · attempt 4/10"] });
    expect(await turnOf(["● ログにはこう出ています。", "", "  ✻ API error · retrying in 4s · attempt 4/10", "", ...input], size))
      .toMatchObject({ kind: "replying" });
  });

  it("狭い画面で折り返した作業中の印の行を、書きかけの返事と読み違えない", async () => {
    expect(await turnOf(["❯ hello", "", "● Misting… (1m 12s · ↓ 2.3k", "  tokens)", "", ...input], size)).toBeNull();
  });

  it("送ったばかりで、まだ何も出ていない画面からは、何も読まない", async () => {
    expect(await turnOf(["● 前の返事です。", "", "❯ 次の依頼", "", ...input], size)).toBeNull();
  });

  it("入力欄が無い画面からは、何も読まない", async () => {
    expect(await turnOf(["● 書きかけの返事です。", "", "$ "], size)).toBeNull();
  });
});
