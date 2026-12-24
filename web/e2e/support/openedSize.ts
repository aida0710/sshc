import { expect, type Page } from "@playwright/test";
import { watchTerminalStream, type TerminalSize } from "./terminalStream";

// watchOpenedSizes は、これから開くセッションの、開く要求に載せた大きさ（載せていなければ null）と、開いたあとに
// ターミナルが測って送った大きさと、ターミナルが受け取った出力を控える。
export function watchOpenedSizes(page: Page) {
  const opened: (TerminalSize | null)[] = [];
  page.on("request", (request) => {
    if (request.method() !== "POST" || !request.url().endsWith("/terminal/sessions")) return;
    const { cols, rows } = request.postDataJSON() as Partial<TerminalSize>;
    opened.push(cols === undefined || rows === undefined ? null : { cols, rows });
  });
  const stream = watchTerminalStream(page);
  return { opened, fitted: stream.sizes, output: stream.output };
}

// expectOpenedAtFittedSize は、最後に開いたセッションを、ターミナルが測った大きさで開いたことを確かめる。比べるのは、
// 前に since 個の大きさを送ったあとの、terminals 個のターミナルが送る大きさである。
export async function expectOpenedAtFittedSize(
  { opened, fitted }: ReturnType<typeof watchOpenedSizes>,
  { since = 0, terminals = 1 }: { since?: number; terminals?: number } = {},
): Promise<void> {
  await expect.poll(() => fitted.length).toBeGreaterThanOrEqual(since + terminals);
  expect(fitted.slice(since, since + terminals)).toEqual(Array.from({ length: terminals }, () => opened.at(-1)));
}
