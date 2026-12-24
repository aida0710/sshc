import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { Installation } from "./environment";
import type { watchOpenedSizes } from "./openedSize";
import { loseTerminalWebGLContext, shownText, terminalKeyboard } from "./terminal";

// Android の /system/bin/sh（mksh）と同じ描き直し方をする、作りもののシェルである。桁数が変わると、プロンプトを
// 全部ではなく、新しい幅で折り返した最後の行だけ、カーソルのある行に描き直す。bash は全部描き直すので、シェルを始めた
// ときの幅が画面と違っても見た目に出ない。
//
// 何かを打つと、知っている桁数を次の行に答える。答えた幅が画面の幅なら、幅が変わったときの描き直しは済んでいる。
// 答えたあとは、カーソルがプロンプトの行を離れているので、幅が変わっても描き直さない。
const shellSource = `
const prompt = process.argv[2];
let columns = process.stdout.columns;
process.stdin.setRawMode(true).resume();
process.stdout.write(prompt);
process.stdin.on("data", () => {
  process.stdout.removeAllListeners("resize");
  process.stdout.write("\\r\\nwidth " + columns);
});
process.stdout.on("resize", () => {
  if (process.stdout.columns === columns) return;
  columns = process.stdout.columns;
  const lastRow = prompt.slice(Math.floor(prompt.length / columns) * columns);
  const blank = columns - lastRow.length - 1;
  process.stdout.write("\\r" + lastRow + " ".repeat(blank) + "\\b".repeat(blank));
});
`;

// startLastRowRedrawingShell は、これから開くローカルシェルを、prompt を1度だけ出して入力を待つ、上の作りものに替える。
// 標準入力が PTY ではないシェル（sshcエンジンが PATH を調べるために起動するもの）は替えない。
export async function startLastRowRedrawingShell(installation: Installation, prompt: string): Promise<void> {
  const script = join(installation.home, "last-row-redrawing-shell.mjs");
  await writeFile(script, shellSource);
  await writeFile(join(installation.home, ".bash_profile"), `[ -t 0 ] && exec '${process.execPath}' '${script}' '${prompt}'\n`);
}

// expectPromptShownOnce は、上の作りもののシェルを開いた画面に、prompt が1度だけ、欠けずに出ていることを確かめる。
// シェルが画面の幅を知るまで待つので、描き直しの前の画面を見て通ることはない。
export async function expectPromptShownOnce(page: Page, { prompt, sizes }: { prompt: string; sizes: ReturnType<typeof watchOpenedSizes> }): Promise<void> {
  await expect.poll(() => sizes.fitted.length).toBeGreaterThan(0);
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Enter");
  const answer = `width ${sizes.fitted[0]!.cols}`;
  await expect.poll(sizes.output).toContain(answer);
  // WebGL の画面からは字を読めないので、DOM の描き方に替えて読む。替えると幅が変わり、カーソルのある行は切れるので、
  // 答えが出て、プロンプトがカーソルのある行でなくなってから替える。
  await loseTerminalWebGLContext(page);
  await expect.poll(() => shownText(page)).toContain(answer);
  // 行の終わりまでの空白は、描き方で、あったりなかったりする。
  expect((await shownText(page)).replace(/\s+/gu, " ").trim()).toBe(`${prompt}${answer}`);
}
