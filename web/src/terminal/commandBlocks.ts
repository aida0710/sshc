import type { IBuffer, IDisposable, IMarker, IParser } from "@xterm/xterm";

// A command block is a command the shell ran and the output it printed, as the
// shell integration marks them (OSC 133: A the prompt, B the end of the prompt,
// C the start of the output, D the end with the exit code). The engine adds the
// time it saw C and D (OSC 7742, internal/terminal/command_times.go), so the
// times are right for history replayed long after, too.

export type CommandStatus = "running" | "succeeded" | "failed" | "finished";

// UnterminatedLine は、改行で終わらなかった出力の最後の行である。次のプロンプトが同じ行に続けて出るので、どこまでが
// 出力かは、コマンドが終わったときの画面からしか読めない。start は、折り返した行のいちばん上である。
type UnterminatedLine = { readonly start: IMarker; readonly text: string };

export type CommandBlock = {
  // start is the line of the prompt the command was typed at.
  readonly start: IMarker;
  // output is the line the output began on.
  readonly output: IMarker;
  // end is the line the next prompt began on, once the command finished.
  end: IMarker | null;
  // unterminatedLine は、出力が改行で終わったか、コマンドがまだ終わっていなければ null。
  unterminatedLine: UnterminatedLine | null;
  readonly command: string;
  readonly directory: string;
  status: CommandStatus;
  exitCode: number | null;
  // startedAt and finishedAt are Unix milliseconds, once the engine has said.
  startedAt: number | null;
  finishedAt: number | null;
};

type BlockTerminal = {
  readonly parser: Pick<IParser, "registerOscHandler">;
  readonly buffer: { readonly active: IBuffer };
  registerMarker(cursorYOffset?: number): IMarker | undefined;
};

export type CommandBlocks = {
  // blocks are the commands whose prompt is still in the scrollback, oldest first.
  blocks(): readonly CommandBlock[];
  // onChange runs when a command starts or finishes, or learns its time.
  onChange(listener: () => void): IDisposable;
  dispose(): void;
};

const commandTimeOSC = 7742;

function statusOf(exitCode: number | null): CommandStatus {
  if (exitCode === null) return "finished";
  return exitCode === 0 ? "succeeded" : "failed";
}

// typedCommand is the text from where the prompt ended to the end of the line
// before the output, with wrapped lines joined.
function typedCommand(buffer: IBuffer, from: { line: number; x: number }, outputLine: number): string {
  let command = "";
  for (let line = from.line; line < outputLine; line += 1) {
    const row = buffer.getLine(line);
    if (row === undefined) break;
    if (line > from.line && !row.isWrapped) command += "\n";
    // A line the next one continues keeps its trailing spaces: they are part of the command.
    const continued = line < outputLine - 1 && buffer.getLine(line + 1)?.isWrapped === true;
    command += row.translateToString(!continued, line === from.line ? from.x : 0);
  }
  return command.trim();
}

// printedLines は、from から to までの行を、折り返しをつないで返す。lastColumn を渡すと、to の行はその桁の手前までを読む。
function printedLines(buffer: IBuffer, { from, to, lastColumn }: { from: number; to: number; lastColumn?: number }): string[] {
  const lines: string[] = [];
  for (let line = from; line <= to; line += 1) {
    const row = buffer.getLine(line);
    if (row === undefined) break;
    const text = row.translateToString(true, 0, line === to ? lastColumn : undefined);
    if (row.isWrapped && lines.length > 0) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines;
}

// unterminatedLineAt は、出力がカーソルの行の途中で終わっていれば、その行を返す。
function unterminatedLineAt(view: BlockTerminal, outputLine: number): UnterminatedLine | null {
  const buffer = view.buffer.active;
  const cursorLine = buffer.baseY + buffer.cursorY;
  if (buffer.cursorX === 0 || cursorLine < outputLine) return null;
  let startLine = cursorLine;
  while (startLine > outputLine && buffer.getLine(startLine)?.isWrapped === true) startLine -= 1;
  const start = view.registerMarker(startLine - cursorLine);
  if (start === undefined) return null;
  return { start, text: printedLines(buffer, { from: startLine, to: cursorLine, lastColumn: buffer.cursorX }).join("") };
}

function exitCodeOf(detail: string): number | null {
  const field = detail.split(";", 1)[0] ?? "";
  return /^-?\d+$/.test(field) ? Number(field) : null;
}

// trackCommandBlocks follows the marks in the output. It only watches: the
// sequences go on to the other handlers.
export function trackCommandBlocks(view: BlockTerminal, { directory }: { directory: () => string }): CommandBlocks {
  let blocks: CommandBlock[] = [];
  let prompt: IMarker | null = null;
  let typedFrom: { marker: IMarker; x: number } | null = null;
  // awaitingEndTime は、直前の D で終わり、エンジンが D の直後に書く時刻をまだ受け取っていないコマンドである。
  let awaitingEndTime: CommandBlock | null = null;
  const listeners = new Set<() => void>();
  const changed = () => {
    for (const listener of listeners) listener();
  };
  const live = () => {
    blocks = blocks.filter((block) => !block.start.isDisposed);
    return blocks;
  };
  // finishAtCursor は、block の出力が、今のカーソルの位置で終わったことにする。
  const finishAtCursor = (block: CommandBlock, exitCode: number | null) => {
    block.exitCode = exitCode;
    block.status = statusOf(exitCode);
    block.end = view.registerMarker(0) ?? null;
    block.unterminatedLine = unterminatedLineAt(view, block.output.line);
    changed();
  };

  const marks = view.parser.registerOscHandler(133, (data) => {
    const separator = data.indexOf(";");
    const kind = separator < 0 ? data : data.slice(0, separator);
    const detail = separator < 0 ? "" : data.slice(separator + 1);
    if (view.buffer.active.type !== "normal") return false;
    if (kind === "A") {
      const marker = view.registerMarker(0);
      if (marker === undefined) return false;
      const previous = live().at(-1);
      // The previous command ends where this prompt begins, if its D came without one.
      if (previous !== undefined && previous.end === null && previous.status !== "running") previous.end = marker;
      // 実行中のままプロンプトが来るのは、コマンドの中でシェルが動き始めたとき（ssh の接続先のシェルなど）である。
      // 中のシェルも D を送るので、外側のコマンドの本当の終わりは見分けられない。ここで、終了コードの分からない
      // 終わりにする。そうしないと、外側のコマンドが終わったあとも実行中のまま残る。
      for (const block of live()) if (block.status === "running") finishAtCursor(block, null);
      prompt?.dispose();
      prompt = marker;
    } else if (kind === "B") {
      const marker = view.registerMarker(0);
      typedFrom?.marker.dispose();
      typedFrom = marker === undefined ? null : { marker, x: view.buffer.active.cursorX };
    } else if (kind === "C") {
      const output = view.registerMarker(0);
      const start = prompt ?? view.registerMarker(-1);
      if (output === undefined || start === undefined) return false;
      const command = typedFrom === null ? "" : typedCommand(view.buffer.active, { line: typedFrom.marker.line, x: typedFrom.x }, output.line);
      typedFrom?.marker.dispose();
      typedFrom = null;
      prompt = null;
      blocks.push({ start, output, end: null, unterminatedLine: null, command, directory: directory(), status: "running", exitCode: null, startedAt: null, finishedAt: null });
      changed();
    } else if (kind === "D") {
      const latest = live().at(-1);
      const running = latest?.status === "running" ? latest : null;
      awaitingEndTime = running;
      if (running !== null) finishAtCursor(running, exitCodeOf(detail));
    }
    return false;
  });

  const times = view.parser.registerOscHandler(commandTimeOSC, (data) => {
    const [kind, time] = data.split(";");
    const at = Number(time);
    if (!Number.isSafeInteger(at)) return true;
    // 開始の時刻は、まだ持っていないコマンドのうち、いちばん新しいもののものである。終了の時刻は、直前の D が終わらせた
    // コマンドのものである。何も終わらせなかった D（外側のシェルが伝えた ssh の終わりなど）の時刻は、どれにも付けない。
    const block = kind === "C" ? [...live()].reverse().find((candidate) => candidate.startedAt === null) ?? null : awaitingEndTime;
    if (block === null) return true;
    if (kind === "C") {
      block.startedAt = at;
    } else {
      block.finishedAt = at;
      awaitingEndTime = null;
    }
    changed();
    return true;
  });

  return {
    blocks: live,
    onChange(listener) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    dispose() {
      marks.dispose();
      times.dispose();
      listeners.clear();
      prompt?.dispose();
      typedFrom?.marker.dispose();
      for (const block of blocks) {
        block.start.dispose();
        block.output.dispose();
        block.end?.dispose();
        block.unterminatedLine?.start.dispose();
      }
      blocks = [];
    },
  };
}

// lastLineOf is the last line of the block: the line before the next prompt,
// or, while it runs, the line the cursor is on.
export function lastLineOf(block: CommandBlock, buffer: IBuffer): number {
  if (block.end !== null && !block.end.isDisposed) return Math.max(block.start.line, block.end.line - 1);
  if (block.status === "running") return buffer.baseY + buffer.cursorY;
  return block.output.line;
}

// blockAtTop is the command whose output fills the top of the view while its
// prompt is scrolled above it, if any.
export function blockAtTop(blocks: readonly CommandBlock[], buffer: IBuffer): CommandBlock | null {
  const top = buffer.viewportY;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index]!;
    if (block.start.line >= top) continue;
    return lastLineOf(block, buffer) >= top ? block : null;
  }
  return null;
}

// outputText is what the command printed, as text.
export function outputText(block: CommandBlock, buffer: IBuffer): string {
  const from = block.output.line;
  const { unterminatedLine } = block;
  if (unterminatedLine === null) return printedLines(buffer, { from, to: lastLineOf(block, buffer) }).join("\n").trimEnd();
  // 消えた印の line は -1 なので、残っている行が無いときは、取っておいた最後の行だけになる。
  const terminated = printedLines(buffer, { from, to: unterminatedLine.start.line - 1 });
  return [...terminated, unterminatedLine.text].join("\n").trimEnd();
}
