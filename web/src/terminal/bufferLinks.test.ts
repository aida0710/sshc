import { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import { bufferRangeText, findBufferLinks } from "./bufferLinks";
import { attachLinkProvider } from "./linkProvider";
import { linkTextNamesTarget, osc8Link } from "./links";
import type { ILinkProvider, ILink } from "@xterm/xterm";

async function terminalWithOutput(output: string, cols = 30): Promise<Terminal> {
  const terminal = new Terminal({ cols, rows: 24, allowProposedApi: true });
  await new Promise<void>((resolve) => terminal.write(output, resolve));
  return terminal;
}

describe("wrapped terminal links", () => {
  const url = "https://example.test/authorize?redirect_uri=http%3A%2F%2F127.0.0.1&state=abc123";

  it("recognizes the whole URL from every wrapped row", async () => {
    const terminal = await terminalWithOutput(url);
    try {
      const expected = {
        match: { kind: "url", text: url, target: url, start: 0, end: url.length },
        range: { start: { x: 1, y: 1 }, end: { x: url.length % 30, y: 3 } },
      };
      for (const row of [1, 2, 3]) {
        expect(findBufferLinks(terminal.buffer.active, row)).toEqual([expected]);
      }
    } finally { terminal.dispose(); }
  });

  it("counts Japanese and emoji prefixes by terminal cells", async () => {
    const terminal = await terminalWithOutput(`説明😀 ${url}`);
    try {
      expect(findBufferLinks(terminal.buffer.active, 2)[0]).toMatchObject({
        match: { target: url },
        // xterm's default Unicode 6 table renders this emoji in one cell.
        range: { start: { x: 7, y: 1 }, end: { x: (6 + url.length) % 30, y: 3 } },
      });
    } finally { terminal.dispose(); }
  });

  it("does not join explicit newlines or unrelated rows", async () => {
    const terminal = await terminalWithOutput("https://example.test/\r\nseparate\r\nplain text");
    try {
      expect(findBufferLinks(terminal.buffer.active, 1)[0]?.match.target).toBe("https://example.test/");
      expect(findBufferLinks(terminal.buffer.active, 2)).toEqual([]);
      expect(findBufferLinks(terminal.buffer.active, 3)).toEqual([]);
    } finally { terminal.dispose(); }
  });

  it("keeps a wide URL character when xterm pads the previous row", async () => {
    const target = "https://a.test/aaaa界/end";
    const terminal = await terminalWithOutput(target, 20);
    try {
      expect(findBufferLinks(terminal.buffer.active, 2)[0]?.match.target).toBe(target);
    } finally { terminal.dispose(); }
  });

  it("keeps the complete URL after the terminal is resized", async () => {
    const terminal = await terminalWithOutput(`${url}\r\n`);
    try {
      terminal.resize(25, 24);
      expect(findBufferLinks(terminal.buffer.active, 3)[0]).toMatchObject({
        match: { target: url },
        range: { start: { x: 1, y: 1 }, end: { x: url.length % 25, y: 4 } },
      });
    } finally { terminal.dispose(); }
  });

  it("opens or selects the full URL when clicked on a continuation row", async () => {
    const terminal = await terminalWithOutput(url);
    let provider: ILinkProvider | undefined;
    terminal.registerLinkProvider = (registered) => { provider = registered; return { dispose() {} }; };
    const opened: string[] = [];
    const selected: string[] = [];
    attachLinkProvider(terminal, { open: (link) => opened.push(link.target), select: (link) => selected.push(link.target), point: () => {} });
    try {
      const links = await new Promise<ILink[] | undefined>((resolve) => provider?.provideLinks(2, resolve));
      expect(links).toHaveLength(1);
      links![0]!.activate(new MouseEvent("click", { metaKey: true }), url);
      links![0]!.activate(new MouseEvent("click"), url);
      expect(opened).toEqual([url]);
      expect(selected).toEqual([url]);
    } finally { terminal.dispose(); }
  });
});

// Claude Code などの全画面のプログラムは、右に余白（4桁）を残して自分で折り返し、続きを字下げして出す。自分で打った
// 依頼の文のように、プログラムが行き先（OSC 8）を付けない URL は、画面の文字からつなぐ。
describe("URLs a program wrapped before its right margin", () => {
  const cols = 47;
  const url = "https://example.test/prompt/very/long/path/that/keeps/going/until/it/wraps?prompt=1";
  // 1行目は「❯ 見て 」（7桁）と URL の36字で、右端の4桁手前で終わる。続きの行は、2桁の字下げと41字である。
  const wrapped = `❯ 見て ${url.slice(0, 36)}\r\n  ${url.slice(36, 77)}\r\n  ${url.slice(77)}\r\n`;

  it("recognizes the whole URL from every row", async () => {
    const terminal = await terminalWithOutput(wrapped, cols);
    try {
      for (const row of [1, 2, 3]) expect(findBufferLinks(terminal.buffer.active, row)[0]?.match.target).toBe(url);
    } finally { terminal.dispose(); }
  });

  it("does not join a URL that ends far from the right edge", async () => {
    const terminal = await terminalWithOutput("see https://example.test/a\r\n  b/c is next\r\n", cols);
    try {
      expect(findBufferLinks(terminal.buffer.active, 1)[0]?.match.target).toBe("https://example.test/a");
      expect(findBufferLinks(terminal.buffer.active, 2)).toEqual([]);
    } finally { terminal.dispose(); }
  });

  // パスは、行の終わりのファイル名と、次の行の語の見分けがつかない。余白の手前で終わる行は、パスではつながない。
  it("does not join a path across a row that ends before the right edge", async () => {
    // 「cd 」と40字で、右端の4桁手前で終わる。
    const path = "/srv/example/very/long/directory/name/ab";
    const terminal = await terminalWithOutput(`cd ${path}\r\n  more/words follow\r\n`, cols);
    try {
      expect(findBufferLinks(terminal.buffer.active, 1).map(({ match }) => match.text)).toEqual([path]);
    } finally { terminal.dispose(); }
  });
});

// The ranges below are the ones xterm.js gives an OSC 8 link: 1-based, the end
// column inclusive, continued across wrapped rows.
describe("the text a link range covers", () => {
  it("reads the label by cells after Japanese text", async () => {
    const terminal = await terminalWithOutput("日本語の説明 https://example.test/", 40);
    try {
      // 日本語の説明 takes 12 cells and the space one more.
      expect(bufferRangeText(terminal.buffer.active, { start: { x: 14, y: 1 }, end: { x: 34, y: 1 } }))
        .toBe("https://example.test/");
    } finally { terminal.dispose(); }
  });

  it("reads the label after a combining character", async () => {
    const terminal = await terminalWithOutput("e\u0301 docs");
    try {
      expect(bufferRangeText(terminal.buffer.active, { start: { x: 3, y: 1 }, end: { x: 6, y: 1 } })).toBe("docs");
    } finally { terminal.dispose(); }
  });

  it("joins a label that wraps onto the next row", async () => {
    const terminal = await terminalWithOutput("see https://example.test/a-long-path", 20);
    try {
      expect(bufferRangeText(terminal.buffer.active, { start: { x: 5, y: 1 }, end: { x: 16, y: 2 } }))
        .toBe("https://example.test/a-long-path");
    } finally { terminal.dispose(); }
  });
});

// 見えない属性（SGR 8）のセルは、xterm.js の描画では何も出ない。リンクの文字は、画面に見える文字だけで読む。
describe("見えないセルを含むリンク", () => {
  const visible = "https://mirage.test";
  const concealed = "@pelican.test/login";
  const output = `${visible}\u001b[8m${concealed}\u001b[28m`;

  it("修飾キーで押すと、見えている文字の行き先だけを開く", async () => {
    const terminal = await terminalWithOutput(output, 80);
    let provider: ILinkProvider | undefined;
    terminal.registerLinkProvider = (registered) => { provider = registered; return { dispose() {} }; };
    const opened: string[] = [];
    attachLinkProvider(terminal, { open: (link) => opened.push(link.target), select: () => {}, point: () => {} });
    try {
      const links = await new Promise<ILink[] | undefined>((resolve) => provider?.provideLinks(1, resolve));
      for (const link of links ?? []) link.activate(new MouseEvent("click", { ctrlKey: true }), link.text);
      expect(opened).toEqual([visible]);
    } finally { terminal.dispose(); }
  });

  it("表示の文字の一部が見えないOSC 8のリンクは、行き先と同じ文字とみなさない", async () => {
    const target = `${visible}${concealed}`;
    const terminal = await terminalWithOutput(`\u001b]8;;${target}\u001b\\${output}\u001b]8;;\u001b\\`, 80);
    try {
      const range = { start: { x: 1, y: 1 }, end: { x: target.length, y: 1 } };
      const link = osc8Link({ target, visibleText: bufferRangeText(terminal.buffer.active, range), start: 0, end: range.end.x });
      expect(link?.text.trim()).toBe(visible);
      expect(linkTextNamesTarget(link!)).toBe(false);
    } finally { terminal.dispose(); }
  });
});
