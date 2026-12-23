import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { shownScreenCells } from "../terminal/screenWaits";
import { claudeCodeInputHasDraft } from "./claudeCodeInputDraft";

// 画面は、Claude Code 2.1.337 の下の部分を tmux の capture-pane -e で写したものと同じ字と飾りで書く。
const rule = `\x1b[38;5;244m${"─".repeat(60)}\x1b[39m`;
const footer = "\x1b[39m  \x1b[38;5;246m⏸ manual mode on · ? for shortcuts\x1b[39m";

function write(view: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => view.write(data, resolve));
}

async function hasDraft(rows: readonly string[], size = { cols: 60, rows: 10 }): Promise<boolean> {
  const view = new Terminal({ ...size, allowProposedApi: true });
  await write(view, rows.join("\r\n"));
  const draft = claudeCodeInputHasDraft(shownScreenCells(view));
  view.dispose();
  return draft;
}

// inputScreens は、本物の Claude Code の画面（make qa-claude-code が撮る）である。名前の終わりは、画面の桁数と行数である。
const inputScreens = join(dirname(fileURLToPath(import.meta.url)), "testdata/claude_code_input");

function recordedScreens(folder: string): [string, string[], { cols: number; rows: number }][] {
  return readdirSync(join(inputScreens, folder)).map((name) => {
    const [, cols, rows] = /-(\d+)x(\d+)\.ansi$/u.exec(name)!;
    return [name, readFileSync(join(inputScreens, folder, name), "utf8").trimEnd().split("\n"), { cols: Number(cols), rows: Number(rows) }];
  });
}

function screen(...input: string[]): string[] {
  return ["● 直しました。", "", rule, ...input, rule, footer];
}

describe("claudeCodeInputHasDraft", () => {
  it.each(recordedScreens("empty"))("何も打っていない入力欄の画面（%s）には、送っていない文が無い", async (_name, rows, size) => {
    expect(await hasDraft(rows, size)).toBe(false);
  });

  it.each(recordedScreens("typed"))("打った文か、停止で戻った文がある画面（%s）には、送っていない文がある", async (_name, rows, size) => {
    expect(await hasDraft(rows, size)).toBe(true);
  });

  it("空の入力欄には、送っていない文が無い", async () => {
    expect(await hasDraft(screen("\x1b[39m❯ "))).toBe(false);
  });

  it("薄い字の候補は、ユーザーが打った文ではない", async () => {
    expect(await hasDraft(screen("\x1b[39m❯ \x1b[2myes\x1b[0m"))).toBe(false);
  });

  it("カーソルが重なって反転した、案内の1文字目は、ユーザーが打った文ではない", async () => {
    expect(await hasDraft(screen("\x1b[39m❯ \x1b[7mO\x1b[27;2mnce fixed, send a message\x1b[0m"))).toBe(false);
  });

  it("カーソルを1文字だけの文に重ねていても、打ちかけの文である", async () => {
    expect(await hasDraft(screen("\x1b[39m❯ \x1b[7my\x1b[0m"))).toBe(true);
  });

  it("ターミナルで打ちかけた文は、送っていない文である", async () => {
    expect(await hasDraft(screen("\x1b[39m❯ half typed"))).toBe(true);
  });

  it("チャットが渡した画像の印だけなら、打ちかけの文は無い", async () => {
    expect(await hasDraft(screen("\x1b[39m❯\u00a0[Image #1] [Image #2] "))).toBe(false);
  });

  it("画像の印のあとに打った文は、打ちかけの文である", async () => {
    expect(await hasDraft(screen("\x1b[39m❯\u00a0[Image #1] half typed"))).toBe(true);
  });

  it("2行目以降に打った文も見る", async () => {
    expect(await hasDraft(screen("\x1b[39m❯ ", "  line two"))).toBe(true);
  });

  it("シェルのコマンドを打つ状態は、空でも送っていない文があるものとする", async () => {
    expect(await hasDraft(screen("! \x1b[39m"))).toBe(true);
  });

  it("許可の確認を出していて入力欄が無い画面では、送っていない文が無い", async () => {
    expect(await hasDraft([
      rule,
      " Bash command",
      "╌".repeat(60),
      " date > stamp.txt",
      " Do you want to proceed?",
      " ❯ 1. Yes",
      "   2. No",
    ])).toBe(false);
  });
});
