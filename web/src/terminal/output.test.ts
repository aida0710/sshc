import { Terminal } from "@xterm/xterm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachOsc52Clipboard } from "./osc52";
import { createTerminalOutput } from "./output";

const encoder = new TextEncoder();

function copyRequest(text: string): string {
  return `\u001b]52;c;${btoa(text)}\u0007`;
}

const cleanups: (() => void)[] = [];

function harness() {
  const terminal = new Terminal({ cols: 80, rows: 24, allowProposedApi: true });
  const output = createTerminalOutput(terminal);
  const writeText = vi.fn(async () => undefined);
  const copied = vi.fn();
  const imageSequences = vi.fn(() => true);
  const imageHandler = terminal.parser.registerOscHandler(1337, imageSequences);
  // What xterm sends back to the program, and whether the parser was in history then.
  const answers: { data: string; replaying: boolean }[] = [];
  const answerListener = terminal.onData((data) => answers.push({ data, replaying: output.isReplaying() }));
  const detachClipboard = attachOsc52Clipboard({
    parser: terminal.parser,
    writesAllowed: () => true,
    replaying: output.isReplaying,
    writeText,
    copied,
  });
  cleanups.push(() => {
    answerListener.dispose();
    imageHandler.dispose();
    detachClipboard();
    output.dispose();
    terminal.dispose();
  });
  return {
    output,
    writeText,
    copied,
    imageSequences,
    answers,
    async expectLine(text: string) {
      await vi.waitFor(() => expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe(text));
    },
  };
}

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("terminal output replay", () => {
  for (const [name, terminator] of [["BEL", "\u0007"], ["ST", "\u001b\\"]] as const) {
    for (const size of ["", ";size=1"]) {
      it(`preserves an image ${size ? "with" : "without"} size ending in ${name} across every byte boundary during replay and live output`, async () => {
        const subject = harness();
        const image = `File=inline=1${size}:YQ==`;
        const history = encoder.encode(`履歴\u001b]1337;${image}${terminator}${copyRequest("old text")}`);
        subject.output.beginReplay({ start: 0, next: history.byteLength, end: history.byteLength, truncated: false });
        const live = encoder.encode(`続き😀\u001b]1337;${image}${terminator}${copyRequest("new text")}`);

        // One byte at a time splits both UTF-8 characters and every OSC delimiter.
        for (const bytes of [history, live]) {
          for (const byte of bytes) subject.output.write(new Uint8Array([byte]));
        }
        await subject.expectLine("履歴続き😀");

        expect(subject.imageSequences.mock.calls).toEqual([[image], [image]]);
        expect(subject.writeText).toHaveBeenCalledTimes(1);
        expect(subject.writeText).toHaveBeenCalledWith("new text");
      });
    }
  }

  it("restores old output without copying and accepts the same text from a new live request", async () => {
    const subject = harness();
    const replay = encoder.encode(`history${copyRequest("copied text")}`);
    subject.output.beginReplay({ start: 0, next: replay.byteLength, end: replay.byteLength, truncated: false });

    // Queue live output before xterm has parsed the replay.
    subject.output.write(replay);
    subject.output.write(encoder.encode(`${copyRequest("copied text")}live`));
    await subject.expectLine("historylive");

    expect(subject.writeText).toHaveBeenCalledTimes(1);
    expect(subject.writeText).toHaveBeenCalledWith("copied text");
    expect(subject.copied).toHaveBeenCalledTimes(1);
  });

  it("keeps split UTF-8 and clipboard sequences intact across replay chunks and a live boundary", async () => {
    const subject = harness();
    const replay = encoder.encode(`履歴${copyRequest("old text")}`);
    const live = encoder.encode(`${copyRequest("new text")}続き`);
    const combined = new Uint8Array(replay.byteLength + live.byteLength);
    combined.set(replay);
    combined.set(live, replay.byteLength);
    const start = 100;
    const next = start + replay.byteLength;
    subject.output.beginReplay({ start, next, end: next, truncated: false });

    subject.output.write(combined.subarray(0, 1));
    subject.output.write(combined.subarray(1, replay.byteLength - 1));
    subject.output.write(combined.subarray(replay.byteLength - 1));
    await subject.expectLine("履歴続き");

    expect(subject.writeText).toHaveBeenCalledTimes(1);
    expect(subject.writeText).toHaveBeenCalledWith("new text");
  });

  it("accepts live clipboard requests immediately after an empty replay", async () => {
    const subject = harness();
    subject.output.beginReplay({ start: 50, next: 50, end: 50, truncated: false });

    subject.output.write(encoder.encode(`${copyRequest("live text")}live`));
    await subject.expectLine("live");

    expect(subject.writeText).toHaveBeenCalledWith("live text");
  });

  it("abandons an incomplete escape sequence when retained output is truncated and keeps the existing screen", async () => {
    const subject = harness();
    subject.output.write(encoder.encode(`before\u001b]52;c;${btoa("incomplete")}`));
    const replay = encoder.encode(`retained${copyRequest("old text")}`);
    const start = 100;
    const next = start + replay.byteLength;
    subject.output.beginReplay({ start, next, end: next, truncated: true });

    subject.output.write(replay);
    subject.output.write(encoder.encode(`${copyRequest("new text")}after`));
    await subject.expectLine("beforeretainedafter");

    expect(subject.writeText).toHaveBeenCalledTimes(1);
    expect(subject.writeText).toHaveBeenCalledWith("new text");
  });

  it("draws the engine's screen before the retained output when the replay is truncated", async () => {
    const subject = harness();
    subject.output.write(encoder.encode("left over"));
    const replay = encoder.encode(" retained");
    const start = 100;
    const next = start + replay.byteLength;
    // What the engine sends for the screen as it stood at start: a line drawn earlier, and the cursor after it.
    subject.output.beginReplay({ start, next, end: next, truncated: true, screen: "\u001b[H\u001b[2Jdrawn earlier\u001b[1;14H\u001b[6n" });

    subject.output.write(replay);
    await subject.expectLine("drawn earlier retained");
    // The screen is history, like the replay: what xterm answers to it is marked so and not sent.
    await vi.waitFor(() => expect(subject.answers).toHaveLength(1));
    expect(subject.answers[0]?.replaying).toBe(true);
  });

  it("draws the engine's screen where output was skipped", async () => {
    const subject = harness();
    subject.output.write(encoder.encode("before"));

    subject.output.skip("\u001b[H\u001b[2Jcaught up");
    subject.output.write(encoder.encode(" after"));
    await subject.expectLine("caught up after");
  });

  it("abandons an incomplete escape sequence where output was skipped and treats what follows as live", async () => {
    const subject = harness();
    subject.output.write(encoder.encode(`before\u001b]52;c;${btoa("incomplete")}`));

    subject.output.skip();
    subject.output.write(encoder.encode(`${copyRequest("new text")}after\u001b[c`));
    await subject.expectLine("beforeafter");

    expect(subject.writeText).toHaveBeenCalledExactlyOnceWith("new text");
    await vi.waitFor(() => expect(subject.answers).toHaveLength(1));
    expect(subject.answers[0]?.replaying).toBe(false);
  });

  it("marks the answers to queries in history as replayed and the answers to live queries as new", async () => {
    const subject = harness();
    const history = encoder.encode("history\u001b[c");
    subject.output.beginReplay({ start: 0, next: history.byteLength, end: history.byteLength, truncated: false });

    subject.output.write(history);
    subject.output.write(encoder.encode("live\u001b[c"));
    await subject.expectLine("historylive");

    await vi.waitFor(() => expect(subject.answers).toHaveLength(2));
    expect(subject.answers.map(({ replaying }) => replaying)).toEqual([true, false]);
  });

  it("stops treating output as history once the replay is parsed, even when nothing live follows", async () => {
    const subject = harness();
    const history = encoder.encode("history");
    subject.output.beginReplay({ start: 0, next: history.byteLength, end: history.byteLength, truncated: false });

    subject.output.write(history);
    await subject.expectLine("history");

    expect(subject.output.isReplaying()).toBe(false);
  });

  it("ignores C1 controls written as UTF-8 instead of starting a sequence", async () => {
    const subject = harness();

    // U+009B would start a CSI that turns the text red and swallows "31m".
    subject.output.write(encoder.encode("plain\u009b31mtext\u009d0;title\u0007"));

    await subject.expectLine("plain31mtext0;title");
  });

  it("says when xterm.js has parsed what was written", async () => {
    const subject = harness();
    const parsed = vi.fn();

    subject.output.write(encoder.encode("first"), parsed);
    subject.output.write(encoder.encode(" second"));
    await subject.expectLine("first second");

    expect(parsed).toHaveBeenCalledOnce();
  });
});

describe("replaying at the size the output was written for", () => {
  // sizedHarness is a terminal of the browser's own size (cols), whose output takes the sizes a replay asks for
  // and goes back to that size when the replay is over, as TerminalView does.
  function sizedHarness(cols: number) {
    const terminal = new Terminal({ cols, rows: 10, allowProposedApi: true });
    const asked: string[] = [];
    const output = createTerminalOutput(terminal, {
      replayAt: (size) => {
        asked.push(`${size.cols}x${size.rows}`);
        terminal.resize(size.cols, size.rows);
      },
      replayed: () => {
        asked.push("replayed");
        terminal.resize(cols, 10);
      },
    });
    cleanups.push(() => {
      output.dispose();
      terminal.dispose();
    });
    // logicalLines joins rows that wrapped, so a line reads the same at any width.
    const logicalLines = () => {
      const lines: string[] = [];
      const buffer = terminal.buffer.active;
      for (let row = 0; row < buffer.length; row++) {
        const line = buffer.getLine(row)!;
        const text = line.translateToString(true);
        if (line.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
        else lines.push(text);
      }
      return lines.filter((line) => line !== "");
    };
    return { output, asked, logicalLines };
  }

  // A shell that edits a long line moves its cursor for the width it has: here back to the start of the line and
  // 50 columns on, which at 120 columns is inside the same row and at 60 columns is on the next one. The next
  // prompt follows on a line of its own (xterm.js leaves the cursor's line as it is when it rewraps).
  const edited = encoder.encode(`${"a".repeat(100)}\r\u001b[50CB\r\n$ `);
  const editedAt120 = `${"a".repeat(50)}B${"a".repeat(49)}`;

  it("writes the history at the width it was written for and rewraps it to the terminal's own", async () => {
    const subject = sizedHarness(60);
    subject.output.beginReplay(
      { start: 0, next: edited.byteLength, end: edited.byteLength, truncated: false, sizes: [{ at: 0, cols: 120, rows: 10 }] },
      { sized: true },
    );
    subject.output.write(edited);

    await vi.waitFor(() => expect(subject.asked).toEqual(["120x10", "replayed"]));
    expect(subject.logicalLines()).toEqual([editedAt120, "$ "]);
  });

  it("takes each later size where the history reached it, even inside one chunk", async () => {
    const subject = sizedHarness(60);
    const before = encoder.encode("first\r\n");
    const history = new Uint8Array([...before, ...edited]);
    subject.output.beginReplay(
      { start: 0, next: history.byteLength, end: history.byteLength, truncated: false, sizes: [{ at: 0, cols: 40, rows: 10 }, { at: before.byteLength, cols: 120, rows: 10 }] },
      { sized: true },
    );
    subject.output.write(history);

    await vi.waitFor(() => expect(subject.asked).toEqual(["40x10", "120x10", "replayed"]));
    expect(subject.logicalLines()).toEqual(["first", editedAt120, "$ "]);
  });

  it("writes at the terminal's own size when it was offline and only catches up", async () => {
    const subject = sizedHarness(60);
    subject.output.beginReplay(
      { start: 0, next: edited.byteLength, end: edited.byteLength, truncated: false, sizes: [{ at: 0, cols: 120, rows: 10 }] },
      { sized: false },
    );
    subject.output.write(edited);
    await new Promise<void>((resolve) => subject.output.write(new Uint8Array(), resolve));

    expect(subject.asked).toEqual([]);
  });

  it("gives the terminal its own size back when the stream closes before the history is over", async () => {
    const subject = sizedHarness(60);
    subject.output.beginReplay(
      { start: 0, next: 1000, end: 1000, truncated: false, sizes: [{ at: 0, cols: 120, rows: 10 }] },
      { sized: true },
    );
    subject.output.write(edited);
    await vi.waitFor(() => expect(subject.asked).toEqual(["120x10"]));

    subject.output.abandonReplay();
    expect(subject.asked).toEqual(["120x10", "replayed"]);
  });
});

describe("画像を読み込んでいるあいだに、画面の大きさを変える", () => {
  // slowImage は、読み込みが終わるまで後ろの出力を待たせる画像の代わりである（@xterm/addon-image と同じく、Promise を
  // 返すハンドラー）。
  const slowImage = "\u001b]1337;File=inline=1:YQ==\u0007";

  function loadingHarness() {
    const terminal = new Terminal({ cols: 80, rows: 24, allowProposedApi: true });
    const output = createTerminalOutput(terminal);
    let finishLoading = () => {};
    const loading = vi.fn(() => new Promise<boolean>((resolve) => { finishLoading = () => resolve(true); }));
    terminal.parser.registerOscHandler(1337, loading);
    cleanups.push(() => {
      output.dispose();
      terminal.dispose();
    });
    return {
      terminal,
      output,
      loading,
      finishLoading: () => finishLoading(),
      lines: () => Array.from({ length: 3 }, (_, row) => terminal.buffer.active.getLine(row)?.translateToString(true)),
    };
  }

  it("読み込みが終わってから大きさが変わり、続きの出力も全部出る", async () => {
    const { terminal, output, loading, finishLoading, lines } = loadingHarness();
    const resize = vi.fn(() => terminal.resize(60, 20));
    output.write(encoder.encode(`before\r\n${slowImage}after\r\n`));
    await vi.waitFor(() => expect(loading).toHaveBeenCalledOnce());

    output.whenParsed(resize);
    output.write(encoder.encode("later"));
    expect(resize).not.toHaveBeenCalled();
    finishLoading();

    await vi.waitFor(() => expect(lines()).toEqual(["before", "after", "later"]));
    expect(resize).toHaveBeenCalledOnce();
    expect([terminal.cols, terminal.rows]).toEqual([60, 20]);
  });

  it("待っているあいだに接続が切れて、次の画像が届いていても、それを読み終えてから変わる", async () => {
    const { terminal, output, loading, finishLoading, lines } = loadingHarness();
    output.write(encoder.encode(slowImage));
    await vi.waitFor(() => expect(loading).toHaveBeenCalledOnce());
    output.whenParsed(() => terminal.resize(60, 20));
    output.write(encoder.encode(`${slowImage}after`));
    output.abandonReplay();
    finishLoading();
    await vi.waitFor(() => expect(loading).toHaveBeenCalledTimes(2));
    expect(terminal.cols).toBe(80);
    finishLoading();

    await vi.waitFor(() => expect(terminal.cols).toBe(60));
    expect(lines()[0]).toBe("after");
  });

  it("届いた出力を読み終えていれば、すぐに変わる", async () => {
    const { output } = loadingHarness();
    await new Promise<void>((resolve) => output.write(encoder.encode("shown"), resolve));
    const resize = vi.fn();
    output.whenParsed(resize);
    expect(resize).toHaveBeenCalledOnce();
  });

  it("待っているあいだに片付けたら、変えない", async () => {
    const { terminal, output, loading, finishLoading } = loadingHarness();
    output.write(encoder.encode(slowImage));
    await vi.waitFor(() => expect(loading).toHaveBeenCalledOnce());
    const resize = vi.fn();
    output.whenParsed(resize);
    output.dispose();
    finishLoading();
    await new Promise<void>((resolve) => terminal.write("", resolve));
    expect(resize).not.toHaveBeenCalled();
  });
});
